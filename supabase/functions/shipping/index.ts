import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.7.1";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

import { DEFAULT_SHIPPER } from "../_shared/config.ts"

// Import carrier-specific modules
import { UPSCarrier } from "../_shared/carriers/ups.ts";
import { FedExCarrier } from "../_shared/carriers/fedex.ts";
import { ShippoCarrier } from "../_shared/carriers/shippo.ts";


// Carrier interface that all carriers must implement
interface ICarrier {
    getRates(shipment: any): Promise<any>;
    createShipment(shipment: any): Promise<any>;
    schedulePickup(pickup: any): Promise<any>;
    trackShipment(trackingNumber: string, carrierSlug?: string): Promise<any>;
    cancelShipment(trackingNumber: string): Promise<any>;
    cancelPickup(confirmationNumber: string, scheduledDate?: string, serviceCode?: string): Promise<any>;
}

// Carrier factory
function getCarrier(carrierName: string, settings: any): ICarrier {
    switch (carrierName.toUpperCase()) {
        case "UPS":
            return new UPSCarrier(settings);
        case "FEDEX":
            return new FedExCarrier(settings);
        case "SHIPPO":
            return new ShippoCarrier(settings);
        // Add more carriers here
        // case "USPS":
        //   return new USPSCarrier(settings);
        default:
            throw new Error(`Unsupported carrier: ${carrierName}`);
    }
}

const handler = async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") {
        return new Response(null, { headers: corsHeaders });
    }

    try {
        const supabase = createClient(SUPABASE_URL!, SUPABASE_SERVICE_ROLE_KEY!);
        const { carrier, action, data } = await req.json();

        if (!carrier) {
            throw new Error("Carrier is required");
        }

        // Fetch carrier settings from database
        const { data: carrierSettings, error: settingsError } = await supabase
            .from("carrier_settings")
            .select("*")
            .eq("carrier", carrier.toUpperCase())
            .eq("is_active", true)
            .single();

        if (settingsError || !carrierSettings) {
            throw new Error(`Carrier ${carrier} is not configured or not active`);
        }

        // Resolve authoritative shipper address from carrier_settings (fallback to DEFAULT_SHIPPER)
        const dbShipperAddr = carrierSettings.shipper_address || {};
        const authoritativeShipper = {
            name: carrierSettings.shipper_name || DEFAULT_SHIPPER.name,
            phone: carrierSettings.shipper_phone || DEFAULT_SHIPPER.phone,
            email: carrierSettings.shipper_email || "sales@livwellresearchlabs.com",
            address: {
                line1: dbShipperAddr.line1 || DEFAULT_SHIPPER.address.line1,
                line2: dbShipperAddr.line2 || "",
                city: dbShipperAddr.city || DEFAULT_SHIPPER.address.city,
                state: dbShipperAddr.state || dbShipperAddr.state_code || DEFAULT_SHIPPER.address.state,
                zip: dbShipperAddr.zip || dbShipperAddr.postal_code || DEFAULT_SHIPPER.address.postal_code,
                postal_code: dbShipperAddr.postal_code || dbShipperAddr.zip || DEFAULT_SHIPPER.address.postal_code,
                country: dbShipperAddr.country || dbShipperAddr.country_code || DEFAULT_SHIPPER.address.country,
            },
        };

        // Ensure get_rates and create_bulk_shipment always use the configured DB shipper address if present
        if (data && dbShipperAddr.line1) {
            if (action === "get_rates" || action === "create_shipment") {
                data.shipper = {
                    ...(data.shipper || {}),
                    ...authoritativeShipper,
                };
            } else if (action === "create_bulk_shipment" && Array.isArray(data.items)) {
                data.items = data.items.map((item: any) => ({
                    ...item,
                    shipper: {
                        ...(item.shipper || {}),
                        ...authoritativeShipper,
                    },
                }));
            }
        }

        // Get carrier instance
        const carrierInstance = getCarrier(carrier, carrierSettings);

        let result;

        switch (action) {
            case "get_rates":
                result = await carrierInstance.getRates(data);
                break;

            case "create_shipment": {
                result = await carrierInstance.createShipment(data);

                // Save shipment to database
                if (result.success) {
                    const { data: savedShipment, error: insertError } = await supabase
                        .from("order_shipments")
                        .insert({
                            order_id: data.orderId,
                            carrier: carrier.toUpperCase(),
                            carrier_account_id: carrierSettings.account_number,
                            service_code: data.serviceCode || carrierSettings.default_service_code,
                            service_name: result.serviceName,
                            tracking_number: result.trackingNumber,
                            tracking_url: result.trackingUrl,
                            label_data: result.labelData,
                            label_format: result.labelFormat || "PDF",
                            label_url: result.labelUrl,
                            weight: data.packages?.[0]?.weight,
                            weight_unit: "LBS",
                            length: data.packages?.[0]?.length,
                            width: data.packages?.[0]?.width,
                            height: data.packages?.[0]?.height,
                            dimension_unit: "IN",
                            ship_from: {
                                ...(carrierSettings.shipper_address || DEFAULT_SHIPPER.address),
                                name: carrierSettings.shipper_name || DEFAULT_SHIPPER.name,
                                phone: carrierSettings.shipper_phone || DEFAULT_SHIPPER.phone,
                                email: carrierSettings.shipper_email || "sales@livwellresearchlabs.com"
                            },
                            ship_to: data.recipient,
                            shipping_cost: data.rateAmount || result.shippingCost || 0,
                            total_cost: data.rateAmount || result.totalCost || 0,
                            currency: "USD",
                            status: "label_created",
                            metadata: { rateAmount: data.rateAmount || result.totalCost || 0 },
                            carrier_response: result.rawResponse,
                        })
                        .select()
                        .single();

                    if (insertError) {
                        console.error("Error saving shipment:", insertError);
                    } else {
                        // Update order with tracking number
                        const { error: orderUpdateError } = await supabase
                            .from("orders")
                            .update({
                                status: "shipped",
                                tracking_number: result.trackingNumber,
                            })
                            .eq("id", data.orderId);

                        if (orderUpdateError) {
                            console.error("Error updating order status:", orderUpdateError);
                        } else {
                            console.log(`Order ${data.orderId} updated to shipped`);
                        }

                        // Add shipmentId to result so it can be used for pickup scheduling
                        if (savedShipment) {
                            result.shipmentId = savedShipment.id;
                        }
                    }
                }
                break;
            }

            case "create_bulk_shipment": {
                if (typeof (carrierInstance as any).createBulkShipment === "function") {
                    result = await (carrierInstance as any).createBulkShipment(data);

                    if (result.success && Array.isArray(result.results)) {
                        for (const itemRes of result.results) {
                            if (itemRes.orderId) {
                                const { error: insertErr } = await supabase
                                    .from("order_shipments")
                                    .insert({
                                        order_id: itemRes.orderId,
                                        carrier: carrier.toUpperCase(),
                                        carrier_account_id: carrierSettings.account_number,
                                        service_code: carrierSettings.default_service_code || "usps_ground_advantage",
                                        service_name: "Shippo Bulk Label",
                                        tracking_number: itemRes.trackingNumber,
                                        tracking_url: itemRes.trackingUrl,
                                        label_url: itemRes.labelUrl || result.batchLabelUrl,
                                        label_format: "PDF",
                                        status: "label_created",
                                        carrier_response: itemRes,
                                    });

                                if (insertErr) {
                                    console.error("Error saving bulk shipment row:", insertErr);
                                }

                                const { error: orderErr } = await supabase
                                    .from("orders")
                                    .update({
                                        status: "label_created",
                                        tracking_number: itemRes.trackingNumber,
                                    })
                                    .eq("id", itemRes.orderId);

                                if (orderErr) {
                                    console.error("Error updating order to label_created:", orderErr);
                                }
                            }
                        }
                    }
                } else {
                    throw new Error(`Carrier ${carrier} does not support bulk batch creation.`);
                }
                break;
            }

            case "schedule_pickup": {
                // Fetch the shipment details needed to schedule a pickup
                const { data: dbShipment, error: dbError } = await supabase
                    .from("order_shipments")
                    .select("*")
                    .eq("id", data.shipmentId)
                    .single();

                if (dbError || !dbShipment) {
                    throw new Error("Shipment not found for pickup scheduling");
                }

                data.shipmentData = dbShipment;

                // Load extra shipments if provided
                let allShipments = [dbShipment];
                if (Array.isArray(data.extraShipmentIds) && data.extraShipmentIds.length > 0) {
                    const { data: extraShipments, error: extraError } = await supabase
                        .from("order_shipments")
                        .select("*")
                        .in("id", data.extraShipmentIds);
                    
                    if (!extraError && extraShipments) {
                        allShipments = [...allShipments, ...extraShipments];
                    }
                }
                data.allShipments = allShipments;

                result = await carrierInstance.schedulePickup(data);

                const formattedPickupDate =
                    data.date && /^\d{8}$/.test(String(data.date))
                        ? `${String(data.date).slice(0, 4)}-${String(data.date).slice(4, 6)}-${String(data.date).slice(6, 8)}`
                        : data.date;

                // Update shipment with pickup info
                if (result.success) {
                    let confirmationNumber = result.confirmationNumber;

                    // If result.confirmationNumber is "ALREADY_SCHEDULED", we need to try to look up
                    // an existing confirmation number for the same carrier and date.
                    if (confirmationNumber === "ALREADY_SCHEDULED") {
                        const { data: existingShipment } = await supabase
                            .from("order_shipments")
                            .select("pickup_confirmation")
                            .eq("carrier", carrier.toUpperCase())
                            .eq("pickup_date", formattedPickupDate)
                            .not("pickup_confirmation", "is", null)
                            .not("pickup_confirmation", "eq", "ALREADY_SCHEDULED")
                            .limit(1)
                            .maybeSingle();

                        if (existingShipment?.pickup_confirmation) {
                            confirmationNumber = existingShipment.pickup_confirmation;
                        }
                    }

                    const shipmentIdsToUpdate = allShipments.map(s => s.id);
                    const orderIdsToUpdate = allShipments.map(s => s.order_id).filter(Boolean);

                    // Update order shipments (preserve pickup location in metadata if FedEx returned one)
                    await supabase
                        .from("order_shipments")
                        .update({
                            pickup_confirmation: confirmationNumber,
                            pickup_date: formattedPickupDate,
                            pickup_ready_time: data.readyTime,
                            pickup_close_time: data.closeTime,
                            ...(result.location
                                ? {
                                      metadata: {
                                          ...(dbShipment.metadata || {}),
                                          pickup_location: result.location,
                                          pickup_carrier_code: result.carrierCode || null,
                                      },
                                  }
                                : {}),
                        })
                        .in("id", shipmentIdsToUpdate);

                    // Update orders status to pickup_scheduled
                    if (orderIdsToUpdate.length > 0) {
                        await supabase
                            .from("orders")
                            .update({
                                status: "pickup_scheduled"
                            })
                            .in("id", orderIdsToUpdate);
                    }

                    // Propagate confirmation number back in response
                    result.confirmationNumber = confirmationNumber;
                }
                break;
            }

            case "track_shipment": {
                // Fetch shipment to get tracking number and carrier response
                const { data: trackShipment, error: trackFetchError } = await supabase
                    .from("order_shipments")
                    .select("*, orders(*)")
                    .eq("id", data.shipmentId)
                    .single();

                if (trackFetchError || !trackShipment) {
                    throw new Error("Shipment not found for tracking");
                }

                // Extract carrier provider slug if available (Shippo specific)
                let carrierSlug;
                if (trackShipment.carrier === "SHIPPO") {
                    // Try to get provider from raw response
                    carrierSlug = trackShipment.carrier_response?.provider || 
                                 trackShipment.carrier_response?.tracking_status?.carrier;
                }

                result = await carrierInstance.trackShipment(trackShipment.tracking_number, carrierSlug);

                // Update shipment status
                if (result.success) {
                    console.log(`[Shipping Handler] Tracking success for ${data.shipmentId}. New status: ${result.status}`);
                    
                    const rawStatusDetails = result.statusDetails || "";
                    const detailText = rawStatusDetails.toLowerCase();
                    const status = result.status?.toLowerCase();
                    const substatus = (result.rawResponse?.tracking_status?.substatus?.code || "").toLowerCase();

                    const isException = 
                        detailText.includes("seized") ||
                        detailText.includes("cntrft") ||
                        detailText.includes("counterfeit") ||
                        detailText.includes("law enforcement") ||
                        detailText.includes("confiscated") ||
                        detailText.includes("return to sender") ||
                        detailText.includes("returned to sender") ||
                        detailText.includes("undeliverable") ||
                        detailText.includes("damaged in transit") ||
                        detailText.includes("destroyed") ||
                        substatus.includes("return_to_sender") ||
                        substatus.includes("package_damaged") ||
                        status === "failure" ||
                        substatus.includes("exception") ||
                        substatus.includes("failure") ||
                        substatus === "action_required";

                    const exceptionReason = (
                        detailText.includes("seized") || detailText.includes("cntrft") || detailText.includes("counterfeit") || detailText.includes("law enforcement")
                    ) ? "Seized by Law Enforcement / Counterfeit Postage" : "Carrier Exception / Delivery Issue";

                    const shipmentStatusToSave = isException ? "exception" : result.status;

                    const { error: shipmentUpdateError } = await supabase
                        .from("order_shipments")
                        .update({
                            status: shipmentStatusToSave,
                            actual_delivery_date: result.deliveredAt,
                            updated_at: new Date().toISOString(),
                            carrier_response: {
                                ...trackShipment.carrier_response,
                                tracking_update: result.rawResponse,
                                last_exception: isException ? {
                                    reason: exceptionReason,
                                    details: rawStatusDetails,
                                    date: result.statusDate || new Date().toISOString()
                                } : (trackShipment.carrier_response?.last_exception || null)
                            }
                        })
                        .eq("id", data.shipmentId);

                    if (shipmentUpdateError) {
                        console.error("[Shipping Handler] Error updating shipment:", shipmentUpdateError);
                    }

                    if (isException) {
                        console.warn(`[Shipping Handler] 🚨 Carrier exception flagged: ${rawStatusDetails}`);
                        if (trackShipment.order_id) {
                            await supabase
                                .from("orders")
                                .update({ status: "carrier_exception" })
                                .eq("id", trackShipment.order_id);

                            // Add order note
                            try {
                                await supabase.from("order_notes").insert({
                                    order_id: trackShipment.order_id,
                                    author_name: "Carrier System (USPS/Shippo)",
                                    note: `🚨 CARRIER EXCEPTION: [${rawStatusDetails || exceptionReason}]. Tracking: ${trackShipment.tracking_number}. Customer update suppressed.`,
                                });
                            } catch (e) {
                                console.error("Error writing exception note:", e);
                            }

                            // Trigger admin alert email
                            try {
                                await fetch(
                                    `${SUPABASE_URL}/functions/v1/send-order-email`,
                                    {
                                        method: "POST",
                                        headers: {
                                            "Content-Type": "application/json",
                                            Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
                                        },
                                        body: JSON.stringify({
                                            order_id: trackShipment.order_id,
                                            type: "carrier_exception_alert",
                                            carrier: trackShipment.carrier || "USPS",
                                            tracking_number: trackShipment.tracking_number,
                                            exception_reason: exceptionReason,
                                            status_details: rawStatusDetails,
                                            status_date: result.statusDate,
                                        }),
                                    }
                                );
                            } catch (e) {
                                console.error("Error sending admin alert:", e);
                            }
                        }
                    } else {
                        // If status is delivered or shipped (or in transit), update the order as well
                        const isShipped = ["shipped", "transit", "in_transit", "out_for_delivery", "pre_transit"].includes(status);
                        const isDelivered = status === "delivered";

                        console.log(`[Shipping Handler] Logic checks: isShipped=${isShipped}, isDelivered=${isDelivered}, currentOrderStatus=${trackShipment.orders?.status}`);

                        if (isShipped || isDelivered) {
                            const newOrderStatus = isDelivered ? "delivered" : 
                                                  (status === "out_for_delivery" ? "out_for_delivery" : 
                                                  (["transit", "in_transit"].includes(status) ? "in_transit" : "shipped"));
                            
                            if (trackShipment.order_id) {
                                console.log(`[Shipping Handler] Attempting to update order ${trackShipment.order_id} to ${newOrderStatus}`);
                                
                                const { data: updatedOrder, error: orderUpdateError } = await supabase
                                    .from("orders")
                                    .update({
                                        status: newOrderStatus
                                    })
                                    .eq("id", trackShipment.order_id)
                                    .select();
                                
                                if (orderUpdateError) {
                                    console.error("[Shipping Handler] Error updating order:", orderUpdateError);
                                } else {
                                    console.log(`[Shipping Handler] Order successfully updated. New data:`, updatedOrder);
                                    
                                    const orderData = Array.isArray(trackShipment.orders) ? trackShipment.orders[0] : trackShipment.orders;
                                    const oldStatus = orderData?.status;

                                    if (newOrderStatus !== oldStatus) {
                                        console.log(`[Shipping Handler] Status changed from ${oldStatus} to ${newOrderStatus}. Triggering email.`);
                                        await fetch(
                                            `${SUPABASE_URL}/functions/v1/send-order-email`,
                                            {
                                                method: "POST",
                                                headers: {
                                                    "Content-Type": "application/json",
                                                    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
                                                },
                                                body: JSON.stringify({
                                                    order_id: trackShipment.order_id,
                                                    type: newOrderStatus,
                                                    status_details: result.statusDetails,
                                                    status_date: result.statusDate,
                                                }),
                                            }
                                        );
                                    }
                                }
                            }
                        }
                    }
                }
                break;
            }

            case "cancel_shipment": {
                // Fetch shipment to get tracking number
                const { data: shipmentToCancel, error: fetchError } = await supabase
                    .from("order_shipments")
                    .select("tracking_number, order_id")
                    .eq("id", data.shipmentId)
                    .single();

                if (fetchError || !shipmentToCancel) {
                    throw new Error("Shipment not found");
                }

                const isDummyTracking = !shipmentToCancel.tracking_number || shipmentToCancel.tracking_number.startsWith("Order #");

                if (isDummyTracking || data.force) {
                    result = { success: true, message: "Cleared invalid/dummy shipment record." };
                } else {
                    try {
                        result = await carrierInstance.cancelShipment(shipmentToCancel.tracking_number);
                    } catch (cErr: any) {
                        console.warn("Carrier cancel failed, proceeding with local clear:", cErr);
                        result = { success: true, message: "Cleared shipment record locally." };
                    }
                }

                // If result is successful or force requested, delete local shipment record
                if (result.success || data.force || isDummyTracking) {
                    // Delete the shipment record entirely
                    await supabase
                        .from("order_shipments")
                        .delete()
                        .eq("id", data.shipmentId);

                    // Check if there are any other active shipments for this order
                    if (shipmentToCancel.order_id) {
                        const { count, error: countError } = await supabase
                            .from("order_shipments")
                            .select("*", { count: "exact", head: true })
                            .eq("order_id", shipmentToCancel.order_id);

                        if (!countError && count === 0) {
                            // No other shipments, revert order status
                            await supabase
                                .from("orders")
                                .update({
                                    status: "ready_to_ship",
                                    tracking_number: null
                                })
                                .eq("id", shipmentToCancel.order_id);

                            console.log(`Order ${shipmentToCancel.order_id} reverted to ready_to_ship`);
                        }
                    }
                }
                break;
            }

            case "cancel_pickup": {
                // Fetch shipment to get details for cancellation (service code, metadata, pickup confirmation)
                const { data: shipment, error: fetchError } = await supabase
                    .from("order_shipments")
                    .select("service_code, metadata, pickup_confirmation, order_id")
                    .eq("id", data.shipmentId)
                    .single();

                if (fetchError) {
                    console.warn("Could not fetch shipment for pickup cancellation:", fetchError);
                }

                const pickupLocation = (shipment?.metadata as any)?.pickup_location;
                result = await (carrierInstance as any).cancelPickup(
                    data.confirmationNumber,
                    data.date,
                    shipment?.service_code,
                    pickupLocation
                );

                // Clear pickup info on ALL shipments sharing this confirmation number
                if (result.success) {
                    const confToClear = data.confirmationNumber || shipment?.pickup_confirmation;

                    if (confToClear) {
                        const { data: affectedShipments } = await supabase
                            .from("order_shipments")
                            .select("id, order_id")
                            .eq("pickup_confirmation", confToClear);

                        await supabase
                            .from("order_shipments")
                            .update({
                                pickup_confirmation: null,
                                pickup_date: null,
                                pickup_ready_time: null,
                                pickup_close_time: null,
                            })
                            .eq("pickup_confirmation", confToClear);

                        const affectedOrderIds = (affectedShipments || [])
                            .map((s: any) => s.order_id)
                            .filter(Boolean);
                        if (affectedOrderIds.length > 0) {
                            await supabase
                                .from("orders")
                                .update({ status: "label_created" })
                                .in("id", affectedOrderIds)
                                .eq("status", "pickup_scheduled");
                        }
                    } else if (data.shipmentId) {
                        await supabase
                            .from("order_shipments")
                            .update({
                                pickup_confirmation: null,
                                pickup_date: null,
                                pickup_ready_time: null,
                                pickup_close_time: null,
                            })
                            .eq("id", data.shipmentId);
                    }
                }
                break;
            }

            default:
                throw new Error(`Unknown action: ${action}`);
        }

        return new Response(JSON.stringify({ success: true, data: result }), {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
    } catch (error: any) {
        console.error("Shipping API Error:", error);
        return new Response(JSON.stringify({ success: false, error: error.message }), {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
    }
};

serve(handler);
