import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { Loader2, Package, Truck, Calendar, Download, Edit2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { DEFAULT_SHIPPER } from "@/lib/constants";
import { TrackingDialog } from "./TrackingDialog";
import { EditAddressDialog } from "./EditAddressDialog";
import { format, addDays } from "date-fns";

interface ShippingDialogProps {
    orderId: string;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onSuccess?: () => void;
}

export const MultiCarrierShippingDialog = ({ orderId, open, onOpenChange, onSuccess }: ShippingDialogProps) => {
    const formatDisplayTime = (timeStr: string) => {
        if (!timeStr) return "N/A";
        // If it's an ISO string (contains T and Z or offset)
        if (timeStr.includes('T')) {
            try {
                return format(new Date(timeStr), 'p'); // e.g., 9:00 AM
            } catch (e) {
                return timeStr;
            }
        }
        return timeStr; // Fallback for "HH:mm"
    };

    const formatDisplayDate = (dateStr: string) => {
        if (!dateStr) return "N/A";
        try {
            // Handle YYYY-MM-DD or ISO
            const date = dateStr.includes('T') ? new Date(dateStr) : new Date(`${dateStr}T12:00:00`);
            return format(date, 'PPP'); // e.g., Apr 8, 2026
        } catch (e) {
            return dateStr;
        }
    };

    const [loading, setLoading] = useState(false);
    const [step, setStep] = useState<'carrier' | 'rates' | 'label' | 'pickup'>('carrier');
    const [autoFetched, setAutoFetched] = useState(false);
    const [trackingOpen, setTrackingOpen] = useState(false);
    const [isCheckingShipment, setIsCheckingShipment] = useState(true);
    const [order, setOrder] = useState<any>(null);

    // Carrier selection
    const [availableCarriers, setAvailableCarriers] = useState<any[]>([]);
    const [selectedCarrier, setSelectedCarrier] = useState<string>("");

    // Rates
    const [rates, setRates] = useState<any[]>([]);
    const [selectedService, setSelectedService] = useState<string>("");
    const [shippingServiceCode, setShippingServiceCode] = useState<string>("");

    // Label
    const [labelUrl, setLabelUrl] = useState<string>("");
    const [trackingNumber, setTrackingNumber] = useState<string>("");
    const [shipmentId, setShipmentId] = useState<string>("");

    // Package dimensions
    const [weight, setWeight] = useState<string>("5");
    const [length, setLength] = useState<string>("12");
    const [width, setWidth] = useState<string>("8");
    const [height, setHeight] = useState<string>("6");
    const [packages, setPackages] = useState<any[]>([]);

    // Pickup details (default to next business day)
    const getNextBusinessDay = () => {
        let d = addDays(new Date(), 1);
        if (d.getDay() === 6) d = addDays(d, 2); // Sat -> Mon
        else if (d.getDay() === 0) d = addDays(d, 1); // Sun -> Mon
        return format(d, 'yyyy-MM-dd');
    };
    const [pickupDate, setPickupDate] = useState<string>(getNextBusinessDay);
    const [pickupReadyTime, setPickupReadyTime] = useState<string>("09:00");
    const [pickupCloseTime, setPickupCloseTime] = useState<string>("17:00");
    const [pickupLocation, setPickupLocation] = useState<string>("FRONT");
    const [pickupInstructions, setPickupInstructions] = useState<string>("Open door from street");
    const [pickupConfirmation, setPickupConfirmation] = useState<string>("");
    const [eligibleShipments, setEligibleShipments] = useState<any[]>([]);
    const [selectedExtraShipmentIds, setSelectedExtraShipmentIds] = useState<string[]>([]);

    // Manual Entry
    const [isManualMode, setIsManualMode] = useState(false);
    const [manualCarrier, setManualCarrier] = useState("");
    const [manualTrackingNumber, setManualTrackingNumber] = useState("");

    useEffect(() => {
        if (open) {
            checkExistingShipment();
            fetchAvailableCarriers();
        }
    }, [open, orderId]);

    const [carrierSettings, setCarrierSettings] = useState<any>(null);

    useEffect(() => {
        const fetchCarrierSettings = async () => {
            if (!selectedCarrier) return;

            try {
                const { data, error } = await supabase
                    .from('carrier_settings')
                    .select('*')
                    .eq('carrier', selectedCarrier)
                    .single();

                if (error) {
                    console.error('Error fetching carrier settings:', error);
                    return;
                }

                if (data) {
                    setCarrierSettings(data);
                }
            } catch (error) {
                console.error('Error fetching carrier settings:', error);
            }
        };

        fetchCarrierSettings();
    }, [selectedCarrier]);

    useEffect(() => {
        if (open) {
            calculateTotalWeight();
        }
    }, [open, orderId]);

    useEffect(() => {
        if (open && selectedCarrier && !autoFetched && !isCheckingShipment && !shipmentId) {
            // Auto-fetch disabled by user request. 
            // The step now stays on 'carrier' until manual click.
            setAutoFetched(true);
        }
    }, [open, selectedCarrier, autoFetched, step, weight, isCheckingShipment, shipmentId]);

    const calculateTotalWeight = async () => {
        try {
            const { data: orderData, error: orderError } = await supabase
                .from("orders")
                .select(`
                    shipping_carrier,
                    shipping_service,
                    shipping_service_code,
                    shipping_cost,
                    shipping_address,
                    order_items(
                        quantity,
                        is_bulk,
                        with_labels,
                        variant:product_variants(*)
                    )
                `)
                .eq("id", orderId)
                .single();

            if (orderError) throw orderError;
            const order_obj = orderData as any;
            setOrder(order_obj);

            // Pre-select carrier if order has one
            if (order_obj.shipping_carrier) {
                setSelectedCarrier(order_obj.shipping_carrier.toUpperCase());
            }
            if (order_obj.shipping_service_code) {
                setShippingServiceCode(order_obj.shipping_service_code);
                if (!selectedService) {
                    setSelectedService(order_obj.shipping_service_code);
                }
            }

            // Calculate package dimensions using multi-parcel logic
            const packagesList: any[] = [];
            const bulkItems = (order_obj.order_items || []).filter((item: any) => item.is_bulk);
            const retailItems = (order_obj.order_items || []).filter((item: any) => !item.is_bulk);

            // Fetch Box Configurations
            const variantIds = (order_obj.order_items || []).map((item: any) => item.variant?.id).filter(Boolean);
            let boxConfigs: any[] = [];
            if (variantIds.length > 0) {
                const { data, error } = await supabase
                    .from('box_configurations')
                    .select('*')
                    .in('variant_id', variantIds);
                if (!error && data) {
                    boxConfigs = data;
                }
            }

            // Process Bulk Items
            bulkItems.forEach((item: any) => {
                const variantId = item.variant?.id;
                const config = boxConfigs.find((bc: any) => bc.variant_id === variantId);
                
                const packsPerBox = config?.packs_per_box || 100;
                const boxL = Number(config?.box_length) || 12;
                const boxW = Number(config?.box_width) || 12;
                const boxH = Number(config?.box_height) || 12;
                const boxWgt = Number(config?.box_weight) || 0.5;
                const itemWgt = Number(item.variant?.weight) || 0.1;

                const qty = Number(item.quantity) || 1;
                
                const fullBoxes = Math.floor(qty / packsPerBox);
                const remainder = qty % packsPerBox;

                // Full boxes
                for (let i = 0; i < fullBoxes; i++) {
                    const boxWeight = parseFloat(((packsPerBox * itemWgt) + boxWgt).toFixed(2));
                    packagesList.push({
                        weight: Math.max(0.1, boxWeight).toFixed(2),
                        length: boxL.toFixed(1),
                        width: boxW.toFixed(1),
                        height: boxH.toFixed(1)
                    });
                }

                // Remainder box
                if (remainder > 0) {
                    const boxWeight = parseFloat(((remainder * itemWgt) + boxWgt).toFixed(2));
                    const scaledHeight = Math.max(2, Math.min(boxH, Math.ceil((remainder / packsPerBox) * boxH)));
                    packagesList.push({
                        weight: Math.max(0.1, boxWeight).toFixed(2),
                        length: boxL.toFixed(1),
                        width: boxW.toFixed(1),
                        height: scaledHeight.toFixed(1)
                    });
                }
            });

            // Process Retail Items (stacked combined box, original logic)
            if (retailItems.length > 0) {
                let maxL = 0;
                let maxW = 0;
                let totalH = 0;
                let totalWeight = 0;

                retailItems.forEach((item: any) => {
                    const qty = item.quantity;
                    const v = item.variant;
                    if (v) {
                        totalWeight += (v.weight || 0.1) * qty;
                        
                        const l = Math.max(v.dimension_length || 0, 1.0);
                        const w = Math.max(v.dimension_width || 0, 1.0);
                        const h = Math.max(v.dimension_height || 0, 1.0);

                        if (l > maxL) maxL = l;
                        if (w > maxW) maxW = w;
                        totalH += h * qty;
                    }
                });

                const finalLength = Math.min(Math.ceil(maxL || 6), 27);
                const finalWidth = Math.min(Math.ceil(maxW || 4), 15);
                const finalHeight = Math.min(Math.ceil(totalH || 4), 17);
                const boxWeight = Math.max(0.3, totalWeight * 0.1);
                const calculatedWeight = parseFloat((totalWeight + boxWeight).toFixed(2));

                packagesList.push({
                    weight: Math.max(0.1, calculatedWeight).toFixed(2),
                    length: finalLength.toFixed(1),
                    width: finalWidth.toFixed(1),
                    height: finalHeight.toFixed(1)
                });
            }

            setPackages(packagesList);

            if (packagesList.length > 0) {
                // Pre-populate the manual inputs with the first package's details
                setWeight(packagesList[0].weight);
                setLength(packagesList[0].length);
                setWidth(packagesList[0].width);
                setHeight(packagesList[0].height);
            } else {
                setWeight("1.0");
                setLength("12.0");
                setWidth("8.0");
                setHeight("6.0");
            }
        } catch (error) {
            console.error("Error calculating weight:", error);
        }
    };

    const checkExistingShipment = async () => {
        setIsCheckingShipment(true);
        try {
            const { data, error } = await supabase
                .from("order_shipments")
                .select("*")
                .eq("order_id", orderId)
                .maybeSingle();

            if (error) throw error;

            if (data) {
                setShipmentId(data.id);
                setTrackingNumber(data.tracking_number);
                setLabelUrl(data.label_url);
                setSelectedCarrier(data.carrier);
                if (data.service_code) {
                    setShippingServiceCode(data.service_code);
                }

                if (data.pickup_confirmation) {
                    setPickupConfirmation(data.pickup_confirmation);
                    setPickupDate(data.pickup_date || "");
                    setPickupReadyTime(data.pickup_ready_time || "");
                    setPickupCloseTime(data.pickup_close_time || "");
                }

                setStep('pickup'); // Go directly to details/pickup view
            } else {
                // Reset if no shipment found (already handled by the other useEffect, but good to ensure)
                // actually the other useEffect clears state when !open.
            }
        } catch (error) {
            console.error("Error checking existing shipment:", error);
        } finally {
            setIsCheckingShipment(false);
        }
    };

    useEffect(() => {
        if (open && step === 'pickup' && !pickupConfirmation && selectedCarrier && shipmentId) {
            fetchEligibleShipments();
        }
    }, [open, step, pickupConfirmation, selectedCarrier, shipmentId]);

    const fetchEligibleShipments = async () => {
        try {
            const sevenDaysAgo = new Date();
            sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

            const { data, error } = await supabase
                .from("order_shipments")
                .select("id, tracking_number, weight, order_id, ship_to, service_code, created_at")
                .eq("carrier", selectedCarrier)
                .is("pickup_confirmation", null)
                .neq("id", shipmentId)
                .gte("created_at", sevenDaysAgo.toISOString());

            if (error) throw error;

            let filtered = data || [];
            if (selectedCarrier.toUpperCase() === "FEDEX") {
                const isFedExGround = (code?: string) => {
                    const upper = (code || "").toUpperCase();
                    return upper.includes("GROUND") || upper === "FDXG" || upper === "FEDEX_HOME_DELIVERY";
                };
                const currentIsGround = isFedExGround(shippingServiceCode || selectedService);
                // Bundle all FedEx Express packages (2Day + Overnight) together in one Express pickup,
                // and keep Ground packages grouped separately.
                filtered = filtered.filter((s: any) => isFedExGround(s.service_code) === currentIsGround);
            } else {
                // Extract provider prefix of current shipment (e.g., "usps" from "usps_ground_advantage")
                const providerPrefix = shippingServiceCode?.split('_')[0]?.toLowerCase();
                if (providerPrefix) {
                    filtered = filtered.filter((s: any) => {
                        const candidatePrefix = s.service_code?.split('_')[0]?.toLowerCase();
                        return !candidatePrefix || candidatePrefix === providerPrefix;
                    });
                }
            }

            setEligibleShipments(filtered);
            setSelectedExtraShipmentIds(filtered.map((s: any) => s.id));
        } catch (error) {
            console.error("Error fetching eligible shipments for pickup:", error);
        }
    };

    useEffect(() => {
        if (!open) {
            // ... (keep existing reset logic)
            setStep("carrier");
            setAvailableCarriers([]);
            setSelectedCarrier("");
            setRates([]);
            setSelectedService("");
            setLabelUrl("");
            setTrackingNumber("");
            setShipmentId("");
            setAutoFetched(false);
            setIsCheckingShipment(true);

            setWeight("");
            setLength("");
            setWidth("");
            setHeight("");

            setPickupDate(getNextBusinessDay());
            setPickupReadyTime("09:00");
            setPickupCloseTime("17:00");
            setPickupLocation("FRONT");
            setPickupInstructions("Open door from street");
            setPickupConfirmation("");
            setEligibleShipments([]);
            setSelectedExtraShipmentIds([]);
            setIsManualMode(false);
            setManualCarrier("");
            setManualTrackingNumber("");
        }
    }, [open]);

    const fetchAvailableCarriers = async () => {
        try {
            const { data, error } = await supabase
                .from("carrier_settings")
                .select("carrier, shipper_name, default_service_code")
                .eq("is_active", true);

            if (error) throw error;
            setAvailableCarriers(data || []);

            // Prefer FEDEX by default if active and no active carrier is already selected
            if (data && data.length > 0) {
                const activeNames = data.map((c: any) => c.carrier);
                if (!selectedCarrier || !activeNames.includes(selectedCarrier)) {
                    const fedexCarrier = data.find((c: any) => c.carrier === "FEDEX");
                    setSelectedCarrier(fedexCarrier ? "FEDEX" : data[0].carrier);
                }
            }
        } catch (error: any) {
            console.error("Error fetching carriers:", error);
            toast.error("Failed to load carriers");
        }
    };

    const getShippingRates = async () => {
        if (!selectedCarrier) {
            toast.error("Please select a carrier");
            return;
        }

        setLoading(true);
        try {
            const { data: order, error: orderError } = await supabase
                .from("orders")
                .select(`
                    *,
                    order_items(
                        quantity,
                        variant:product_variants(weight)
                    )
                `)
                .eq("id", orderId)
                .single();

            if (orderError) throw orderError;

            // Weight is already calculated and set in state by calculateTotalWeight
            // But we keep this logic as a fallback or in case it wasn't set yet for some reason, 
            // though calculateTotalWeight is better as it runs on open.
            // actually, we can remove the weight calculation here to avoid overwriting user manual input 
            // if they changed it before clicking "Get Rates", 
            // BUT the original code was overwriting it every time. 
            // Let's REMOVE it from here so we don't overwrite user changes.
            // User asked: "que cargue el peso por defecto... Actualmente se actualiza... cuando le doy Get Shipping Rates solamente"
            // So we moved it to initial load (above) and remove it from here.

            const finalPackages = packages.length > 0 ? packages.map(pkg => ({
                weight: parseFloat(String(pkg.weight)),
                length: parseFloat(String(pkg.length)),
                width: parseFloat(String(pkg.width)),
                height: parseFloat(String(pkg.height))
            })) : [{
                weight: parseFloat(weight),
                length: parseFloat(length),
                width: parseFloat(width),
                height: parseFloat(height),
            }];

            const { data, error } = await supabase.functions.invoke("shipping", {
                body: {
                    carrier: selectedCarrier,
                    action: "get_rates",
                    data: {
                        shipper: {
                            name: carrierSettings?.shipper_name || DEFAULT_SHIPPER.name,
                            phone: carrierSettings?.shipper_phone || DEFAULT_SHIPPER.phone,
                            email: carrierSettings?.shipper_email || "sales@livwellresearchlabs.com",
                            address: {
                                line1: carrierSettings?.shipper_address?.line1 || DEFAULT_SHIPPER.address.line1,
                                city: carrierSettings?.shipper_address?.city || DEFAULT_SHIPPER.address.city,
                                state: carrierSettings?.shipper_address?.state || carrierSettings?.shipper_address?.state_code || DEFAULT_SHIPPER.address.state,
                                zip: carrierSettings?.shipper_address?.zip || carrierSettings?.shipper_address?.postal_code || DEFAULT_SHIPPER.address.zip,
                                country: carrierSettings?.shipper_address?.country || carrierSettings?.shipper_address?.country_code || "US",
                            },
                        },
                        recipient: {
                            name: (order.shipping_address as any)?.full_name || 
                                  (order.shipping_address as any)?.name || 
                                  order.customer_name || 
                                  (order.customer_profile as any)?.full_name || 
                                  "Customer",
                            phone: (order.shipping_address as any)?.phone || (order as any)?.customer_phone || (order as any)?.phone || "",
                            address: order.shipping_address || {},
                        },
                        orderId: orderId,
                        packages: finalPackages,
                    },
                },
            });

            if (error) throw error;

            let fetchedRates = data.data?.rates || [];

            // Filter FedEx rates to standard parcel services (2Day, Overnight, Express Saver, Ground/Home)
            if (selectedCarrier === 'FEDEX') {
                const allowedFedExAdminCodes = [
                    'FEDEX_2_DAY',
                    'FEDEX_2_DAY_AM',
                    'STANDARD_OVERNIGHT',
                    'PRIORITY_OVERNIGHT',
                    'FIRST_OVERNIGHT',
                    'FEDEX_EXPRESS_SAVER',
                    'FEDEX_GROUND',
                    'GROUND_HOME_DELIVERY',
                    'FEDEX_HOME_DELIVERY',
                ];
                const filtered = fetchedRates.filter((rate: any) => {
                    const code = (rate.serviceCode || rate.service_code || "").toUpperCase();
                    return allowedFedExAdminCodes.includes(code);
                });
                if (filtered.length > 0) {
                    fetchedRates = filtered;
                }
            }

            // Sort rates: prioritize FEDEX_2_DAY or matching order service, then ascending cost
            fetchedRates.sort((a: any, b: any) => a.cost - b.cost);

            setRates(fetchedRates);
            
            // Try to match the original shipping service code or name if it exists, fallback to FEDEX_2_DAY
            const matchingService = fetchedRates.find((r: any) => 
                (r.serviceCode && shippingServiceCode && r.serviceCode.toLowerCase() === shippingServiceCode.toLowerCase()) ||
                (r.serviceName && order.shipping_service && r.serviceName.toLowerCase() === order.shipping_service.toLowerCase())
            ) || fetchedRates.find((r: any) => (r.serviceCode || "").toUpperCase() === "FEDEX_2_DAY");

            if (matchingService) {
                setSelectedService(matchingService.serviceCode);
            } else if (fetchedRates.length > 0) {
                setSelectedService(fetchedRates[0].serviceCode);
            }
            
            setStep('rates');
            toast.success("Rates retrieved successfully");
        } catch (error: any) {
            console.error("Error getting rates:", error);
            toast.error(error.message || "Failed to get shipping rates");
        } finally {
            setLoading(false);
        }
    };

    const createShippingLabel = async () => {
        if (!selectedService) {
            toast.error("Please select a shipping service");
            return;
        }

        setLoading(true);
        try {
            const { data: order, error: orderError } = await supabase
                .from("orders")
                .select("*")
                .eq("id", orderId)
                .single();

            if (orderError) throw orderError;
 
            // --- ADDED: Address Validation Step ---
            // Validate address with Edge Function before attempting purchase
            try {
                const { data: validationData, error: validationError } = await supabase.functions.invoke("validate-address", {
                    body: { address: order.shipping_address }
                });

                if (!validationError && validationData && validationData.valid === false) {
                    const confirmProceed = confirm(
                        `Address Validation Warning: ${validationData.note || "The address might be invalid."}\n\n` +
                        `Most carriers (like USPS) will fail to create a label if the address is not found.\n\n` +
                        `Do you want to try anyway?`
                    );
                    if (!confirmProceed) {
                        setLoading(false);
                        return;
                    }
                }
            } catch (vErr) {
                console.warn("Address validation service unavailable, proceeding with caution:", vErr);
            }
            // ---------------------------------------

            let customerName = (order.shipping_address as any)?.full_name || 
                               (order.shipping_address as any)?.name || 
                               order.customer_name || 
                               "";

            if (!customerName || customerName === "Customer") {
                if (order.user_id) {
                    const { data: profile, error: profileError } = await supabase
                        .from("profiles")
                        .select("full_name")
                        .eq("user_id", order.user_id)
                        .single();

                    if (!profileError && profile?.full_name) {
                        customerName = profile.full_name;
                    }
                }
            }

            if (!customerName || customerName === "Customer") {
                customerName = order.customer_email ? order.customer_email.split('@')[0] : "Customer";
            }

            const customerPhone = (order.shipping_address as any)?.phone || 
                                  (order as any)?.customer_phone || 
                                  (order.customer_profile as any)?.phone || 
                                  "";

            const finalPackages = packages.length > 0 ? packages.map(pkg => ({
                weight: parseFloat(String(pkg.weight)),
                length: parseFloat(String(pkg.length)),
                width: parseFloat(String(pkg.width)),
                height: parseFloat(String(pkg.height))
            })) : [{
                weight: parseFloat(weight),
                length: parseFloat(length),
                width: parseFloat(width),
                height: parseFloat(height),
            }];

            const { data, error } = await supabase.functions.invoke("shipping", {
                body: {
                    carrier: selectedCarrier,
                    action: "create_shipment",
                    data: {
                        orderId: orderId,
                        serviceCode: selectedService,
                        serviceName: rates.find(r => r.serviceCode === selectedService)?.serviceName || "Standard Shipping",
                        rateAmount: rates.find(r => r.serviceCode === selectedService)?.cost || 0,
                        description: `Order #${order.id.slice(0, 8)}`,
                        shipper: {
                            name: carrierSettings?.shipper_name || DEFAULT_SHIPPER.name,
                            phone: carrierSettings?.shipper_phone || DEFAULT_SHIPPER.phone,
                            email: carrierSettings?.shipper_email || "sales@livwellresearchlabs.com",
                            address: {
                                line1: carrierSettings?.shipper_address?.line1 || DEFAULT_SHIPPER.address.line1,
                                city: carrierSettings?.shipper_address?.city || DEFAULT_SHIPPER.address.city,
                                state: carrierSettings?.shipper_address?.state || carrierSettings?.shipper_address?.state_code || DEFAULT_SHIPPER.address.state,
                                zip: carrierSettings?.shipper_address?.zip || carrierSettings?.shipper_address?.postal_code || DEFAULT_SHIPPER.address.zip,
                                country: carrierSettings?.shipper_address?.country || carrierSettings?.shipper_address?.country_code || DEFAULT_SHIPPER.address.country,
                            },
                        },
                        recipient: {
                            name: customerName,
                            phone: customerPhone,
                            address: order.shipping_address || {},
                        },
                        packages: finalPackages,
                    },
                },
            });

            if (error) throw error;

            if (data.data?.success) {
                setTrackingNumber(data.data.trackingNumber);
                setLabelUrl(data.data.labelUrl || `data:application/pdf;base64,${data.data.labelData}`);
                setShipmentId(data.data.shipmentId);

                toast.success("Shipping label created successfully!");
                onSuccess?.();
                setStep('pickup');

                // Update order status
                await supabase
                    .from("orders")
                    .update({ status: "label_created" })
                    .eq("id", orderId);
            } else if (data.error) {
                throw new Error(data.error);
            } else {
                throw new Error("Failed to create shipping label.");
            }
        } catch (error: any) {
            console.error("Error creating label:", error);
            toast.error(error.message || "Failed to create shipping label");
        } finally {
            setLoading(false);
        }
    };

    const getComputedPackageCount = () => {
        return 1 + selectedExtraShipmentIds.length;
    };

    const getComputedTotalWeight = () => {
        const baseWeight = parseFloat(weight) || 0;
        const extraWeight = selectedExtraShipmentIds.reduce((sum, id) => {
            const s = eligibleShipments.find(ship => ship.id === id);
            return sum + (s?.weight ? parseFloat(s.weight) : 0);
        }, 0);
        return parseFloat((baseWeight + extraWeight).toFixed(2));
    };

    const schedulePickup = async () => {
        if (!pickupDate) {
            toast.error("Please select a pickup date");
            return;
        }

        setLoading(true);
        try {
            const formatEasternISO = (dateStr: string, timeStr: string) => {
                const dateObj = new Date(`${dateStr}T${timeStr}:00`);
                try {
                    const formatter = new Intl.DateTimeFormat('en-US', {
                        timeZone: 'America/New_York',
                        timeZoneName: 'longOffset'
                    });
                    const parts = formatter.formatToParts(dateObj);
                    const offsetString = parts.find(p => p.type === 'timeZoneName')?.value || 'GMT-4';
                    const match = offsetString.match(/GMT([-+]\d+)(?::(\d+))?/);
                    let offset = "-04:00"; 
                    if (match) {
                        const sign = match[1];
                        const hours = String(Math.abs(parseInt(sign))).padStart(2, '0');
                        const mins = match[2] || "00";
                        offset = `${sign.startsWith('+') ? '+' : '-'}${hours}:${mins}`;
                    }
                    return `${dateStr}T${timeStr}:00${offset}`;
                } catch (e) {
                    console.error("Timezone formatting error, falling back to -04:00", e);
                    return `${dateStr}T${timeStr}:00-04:00`;
                }
            };

            const readyISO = formatEasternISO(pickupDate, pickupReadyTime);
            const closeISO = formatEasternISO(pickupDate, pickupCloseTime);

            const { data, error } = await supabase.functions.invoke("shipping", {
                body: {
                    carrier: selectedCarrier,
                    action: "schedule_pickup",
                    data: {
                        shipmentId: shipmentId,
                        extraShipmentIds: selectedExtraShipmentIds,
                        serviceCode: shippingServiceCode || selectedService || undefined,
                        date: pickupDate,
                        readyTime: readyISO,
                        closeTime: closeISO,
                        packageLocation: pickupLocation,
                        packageCount: getComputedPackageCount(),
                        totalWeight: getComputedTotalWeight(),
                        instructions: pickupInstructions,
                    },
                },
            });

            if (error) throw error;

            if (data.error) {
                throw new Error(data.error);
            }

            if (!data.data?.success) {
                const errMsg = data.data?.rawResponse?.error || data.error || "Failed to schedule pickup with this carrier.";
                throw new Error(errMsg);
            }

            toast.success("Pickup scheduled successfully!");

            // Update order status
            await supabase
                .from("orders")
                .update({ status: "pickup_scheduled" })
                .eq("id", orderId);

            onSuccess?.();
            onOpenChange(false);
        } catch (error: any) {
            console.error("Error scheduling pickup:", error);
            toast.error(error.message || "Failed to schedule pickup");
        } finally {
            setLoading(false);
        }
    };

    const cancelPickup = async () => {
        if (!pickupConfirmation || !shipmentId) return;

        if (!confirm("Are you sure you want to cancel this pickup?")) return;

        setLoading(true);
        try {
            const { data, error } = await supabase.functions.invoke("shipping", {
                body: {
                    carrier: selectedCarrier,
                    action: "cancel_pickup",
                    data: {
                        shipmentId: shipmentId,
                        confirmationNumber: pickupConfirmation,
                        date: pickupDate,
                    },
                },
            });

            if (error) throw error;

            if (data.error) {
                throw new Error(data.error);
            }

            if (!data.data?.success) {
                const errMsg = data.data?.rawResponse?.error || "Failed to cancel pickup for this carrier.";
                throw new Error(errMsg);
            }

            setPickupConfirmation("");
            setPickupDate("");
            setPickupReadyTime("09:00");
            setPickupCloseTime("17:00");
            toast.success("Pickup cancelled successfully");
        } catch (error: any) {
            console.error("Error cancelling pickup:", error);
            toast.error(error.message || "Failed to cancel pickup");
        } finally {
            setLoading(false);
        }
    };

    const cancelShipment = async () => {
        if (!shipmentId) return;

        if (!confirm("Are you sure you want to cancel this shipment? This will void the label.")) return;

        setLoading(true);
        try {
            const { data, error } = await supabase.functions.invoke("shipping", {
                body: {
                    carrier: selectedCarrier,
                    action: "cancel_shipment",
                    data: {
                        shipmentId: shipmentId,
                    },
                },
            });

            if (error) throw error;

            if (data.error) {
                throw new Error(data.error);
            }

            if (!data.data?.success) {
                const errMsg = data.data?.rawResponse?.error || "Failed to cancel shipment for this carrier.";
                throw new Error(errMsg);
            }

            toast.success("Shipment cancelled successfully");
            onSuccess?.();
            onOpenChange(false);
        } catch (error: any) {
            console.error("Error cancelling shipment:", error);
            toast.error(error.message || "Failed to cancel shipment");
        } finally {
            setLoading(false);
        }
    };

    const trackShipment = () => {
        if (!trackingNumber) {
            toast.error("No tracking number available");
            return;
        }
        setTrackingOpen(true);
    };

    const handleSaveManualTracking = async () => {
        if (!manualCarrier || !manualTrackingNumber) {
            toast.error("Please provide both carrier and tracking number");
            return;
        }

        setLoading(true);
        try {
            // 1. Create order shipment
            const { error: shipmentError } = await supabase
                .from("order_shipments")
                .insert({
                    order_id: orderId,
                    carrier: manualCarrier,
                    tracking_number: manualTrackingNumber,
                    status: 'label_created',
                    service_code: 'MANUAL',
                    service_name: 'Manual Entry'
                });

            if (shipmentError) throw shipmentError;

            // 2. Update order status to shipped
            const { error: orderError } = await supabase
                .from("orders")
                .update({ status: 'shipped' })
                .eq("id", orderId);

            if (orderError) throw orderError;

            // 3. Trigger email
            await supabase.functions.invoke("send-order-email", {
                body: {
                    order_id: orderId,
                    type: "shipped"
                }
            });

            toast.success("Tracking information saved and customer notified!");
            onSuccess?.();
            onOpenChange(false);
        } catch (error: any) {
            console.error("Error saving manual tracking:", error);
            toast.error(error.message || "Failed to save tracking information");
        } finally {
            setLoading(false);
        }
    };

    const downloadLabel = async () => {
        if (!labelUrl) return;

        window.open(labelUrl, '_blank', 'noopener,noreferrer');

        try {
            // Update order_shipments printed_at in metadata
            if (shipmentId) {
                const { data: currentShipment } = await supabase
                    .from("order_shipments")
                    .select("metadata")
                    .eq("id", shipmentId)
                    .single();
                
                const currentMetadata = currentShipment?.metadata || {};
                const newMetadata = {
                    ...(typeof currentMetadata === 'object' && currentMetadata !== null ? currentMetadata : {}),
                    printed_at: new Date().toISOString()
                };

                await supabase
                    .from("order_shipments")
                    .update({ metadata: newMetadata })
                    .eq("id", shipmentId);
            }

            // Get current order status
            const { data: currentOrder } = await supabase
                .from("orders")
                .select("status")
                .eq("id", orderId)
                .single();

            if (currentOrder && (currentOrder.status === 'label_created' || currentOrder.status === 'pickup_scheduled')) {
                
                // Update to shipped
                const { error: updateError } = await supabase
                    .from("orders")
                    .update({ status: 'shipped' })
                    .eq("id", orderId);

                if (updateError) throw updateError;

                // Trigger email notification
                await supabase.functions.invoke("send-order-email", {
                    body: {
                        order_id: orderId,
                        type: "shipped"
                    }
                });

                toast.success("Order marked as shipped and customer notified");
                onSuccess?.(); // Refresh UI
            }
        } catch (error: any) {
            console.error("Error updating status on download:", error);
            // We don't toast error here because the download already happened, 
            // and we don't want to confuse the user if the status update fails silently.
        }
    };

    const renderShipmentSummary = () => {
        if (!order) return null;

        const recipient = order.shipping_address as any;
        const shipperName = carrierSettings?.shipper_name || DEFAULT_SHIPPER.name;
        const shipperAddr = carrierSettings?.shipper_address || DEFAULT_SHIPPER.address;

        return (
            <Card className="bg-muted/30 border-dashed mb-4">
                <CardHeader className="py-3">
                    <CardTitle className="text-sm font-medium flex items-center gap-2">
                        <Truck className="h-4 w-4 text-primary" />
                        Shipment Details Pre-verification
                    </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4 py-3 text-xs">
                    <div className="space-y-1">
                        <p className="font-semibold text-muted-foreground uppercase tracking-wider text-[10px]">From (Origin)</p>
                        <p className="font-medium">{shipperName}</p>
                        <p>{shipperAddr.line1}</p>
                        <p>{shipperAddr.city}, {shipperAddr.state_code || shipperAddr.state} {shipperAddr.postal_code || shipperAddr.zip}</p>
                    </div>
                    <div className="space-y-1">
                        <p className="font-semibold text-muted-foreground uppercase tracking-wider text-[10px]">To (Destination)</p>
                        <p className="font-medium">{recipient?.full_name || recipient?.name || "Customer"}</p>
                        <p>{recipient?.line1}</p>
                        <p>{recipient?.city}, {recipient?.state} {recipient?.postal_code || recipient?.zip}</p>
                        <div className="pt-1">
                             <EditAddressDialog 
                                orderId={orderId} 
                                currentAddress={recipient} 
                                onSuccess={() => {
                                    calculateTotalWeight(); // This refreshes the 'order' state and recalculates weights
                                    onSuccess?.(); // Refresh parent view if needed
                                }}
                                trigger={
                                    <Button variant="link" size="sm" className="h-4 p-0 text-[10px] text-primary hover:text-primary/80">
                                        <Edit2 className="h-2.5 w-2.5 mr-1" />
                                        Correct Address
                                    </Button>
                                }
                            />
                        </div>
                    </div>
                    <div className="col-span-1 md:col-span-2 pt-2 border-t mt-1 space-y-2">
                        <div className="flex justify-between items-center text-[10px] bg-primary/5 p-2 rounded border border-primary/10">
                            <div className="flex items-center gap-2">
                                <span className="font-semibold text-muted-foreground uppercase">Customer Chosen:</span>
                                <span className="font-bold text-primary">{order.shipping_service || "Standard"}</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <span className="font-semibold text-muted-foreground uppercase">Paid:</span>
                                <span className="font-bold text-primary">${(order.shipping_cost || 0).toFixed(2)}</span>
                            </div>
                        </div>
                        <div className="flex justify-between items-center px-1">
                             <div className="flex items-center gap-3">
                                <span className="flex items-center gap-1 font-medium text-primary"><Package className="h-3 w-3" /> {weight || "0"} lbs</span>
                                <span className="text-muted-foreground">|</span>
                                <span className="font-medium">{length || "0"} x {width || "0"} x {height || "0"} in</span>
                             </div>
                             {selectedCarrier && <Badge variant="secondary">{selectedCarrier}</Badge>}
                        </div>
                    </div>
                </CardContent>
            </Card>
        );
    };

    return (
        <>
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Create Shipping Label</DialogTitle>
                    <DialogDescription>
                        Multi-carrier shipping support
                    </DialogDescription>
                </DialogHeader>

                {isCheckingShipment ? (
                    <div className="flex flex-col items-center justify-center py-8">
                        <Loader2 className="h-8 w-8 animate-spin text-primary mb-4" />
                        <p className="text-sm text-muted-foreground">Checking existing shipments...</p>
                    </div>
                ) : (
                    <>
                        {(step === 'carrier' || step === 'rates') && renderShipmentSummary()}
                        {step === 'carrier' && (
                            isManualMode ? (
                                <Card>
                                    <CardHeader>
                                        <CardTitle>Manual Tracking Entry</CardTitle>
                                        <CardDescription>Enter details for a shipment created outside the app</CardDescription>
                                    </CardHeader>
                                    <CardContent className="space-y-4">
                                        <div className="space-y-2">
                                            <Label>Carrier</Label>
                                            <Select value={manualCarrier} onValueChange={setManualCarrier}>
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Select carrier" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {availableCarriers.map((carrier) => (
                                                        <SelectItem key={carrier.carrier} value={carrier.carrier}>
                                                            {carrier.carrier}
                                                        </SelectItem>
                                                    ))}
                                                    <SelectItem value="UPS">UPS</SelectItem>
                                                    <SelectItem value="USPS">USPS</SelectItem>
                                                    <SelectItem value="FEDEX">FedEx</SelectItem>
                                                    <SelectItem value="DHL">DHL</SelectItem>
                                                    <SelectItem value="OTHER">Other</SelectItem>
                                                </SelectContent>
                                            </Select>
                                        </div>
                                        <div className="space-y-2">
                                            <Label>Tracking Number</Label>
                                            <Input 
                                                placeholder="Enter tracking number"
                                                value={manualTrackingNumber}
                                                onChange={(e) => setManualTrackingNumber(e.target.value)}
                                            />
                                        </div>
                                        <div className="flex flex-col gap-2 pt-2">
                                            <Button 
                                                onClick={handleSaveManualTracking}
                                                disabled={loading}
                                                className="w-full"
                                            >
                                                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                                Save Tracking & Notify Customer
                                            </Button>
                                            <Button 
                                                variant="ghost" 
                                                onClick={() => setIsManualMode(false)}
                                                className="w-full"
                                            >
                                                Back to Shipping Rates
                                            </Button>
                                        </div>
                                    </CardContent>
                                </Card>
                            ) : (
                                <div className="space-y-4">
                                    <Card>
                                        <CardHeader>
                                            <CardTitle>Select Carrier</CardTitle>
                                            <CardDescription>Choose your shipping carrier</CardDescription>
                                        </CardHeader>
                                        <CardContent className="space-y-4">
                                            {availableCarriers.length === 0 ? (
                                                <p className="text-sm text-muted-foreground">
                                                    No carriers configured. Please configure carriers in settings.
                                                </p>
                                            ) : (
                                                <>
                                                    <Select value={selectedCarrier} onValueChange={setSelectedCarrier}>
                                                        <SelectTrigger>
                                                            <SelectValue placeholder="Select carrier" />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            {availableCarriers.map((carrier) => (
                                                                <SelectItem key={carrier.carrier} value={carrier.carrier}>
                                                                    <div className="flex items-center gap-2">
                                                                        <Badge variant="outline">{carrier.carrier}</Badge>
                                                                        <span className="text-sm text-muted-foreground">
                                                                            {carrier.shipper_name}
                                                                        </span>
                                                                    </div>
                                                                </SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>

                                                    {packages.length > 1 ? (
                                                        <div className="space-y-3 border p-4 rounded-lg bg-muted/20">
                                                            <Label className="font-semibold text-xs tracking-wider uppercase text-muted-foreground">Packages Details (Multi-Parcel Split)</Label>
                                                            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                                                                {packages.map((pkg, idx) => (
                                                                    <div key={idx} className="flex gap-2 items-center text-xs bg-background p-2 rounded border justify-between">
                                                                        <span className="font-bold text-muted-foreground">Box {idx + 1}:</span>
                                                                        <span className="font-medium">{pkg.weight} lbs</span>
                                                                        <span className="text-muted-foreground">|</span>
                                                                        <span className="font-mono">{pkg.length}x{pkg.width}x{pkg.height} in</span>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                            <p className="text-[10px] text-muted-foreground leading-normal">
                                                                This shipment is split into multiple packages based on the box configurations defined for the purchased variants. Shippo rates will cover all packages.
                                                            </p>
                                                        </div>
                                                    ) : (
                                                        <div className="grid grid-cols-2 gap-4">
                                                            <div>
                                                                <Label>Weight (lbs) <span className="text-destructive">*</span></Label>
                                                                <Input
                                                                    type="number"
                                                                    value={weight}
                                                                    onChange={(e) => setWeight(e.target.value)}
                                                                    step="0.01"
                                                                    required
                                                                />
                                                            </div>
                                                            <div>
                                                                <Label>Length (in) <span className="text-destructive">*</span></Label>
                                                                <Input
                                                                    type="number"
                                                                    value={length}
                                                                    onChange={(e) => setLength(e.target.value)}
                                                                    required
                                                                />
                                                            </div>
                                                            <div>
                                                                <Label>Width (in) <span className="text-destructive">*</span></Label>
                                                                <Input
                                                                    type="number"
                                                                    value={width}
                                                                    onChange={(e) => setWidth(e.target.value)}
                                                                    required
                                                                />
                                                            </div>
                                                            <div>
                                                                <Label>Height (in) <span className="text-destructive">*</span></Label>
                                                                <Input
                                                                    type="number"
                                                                    value={height}
                                                                    onChange={(e) => setHeight(e.target.value)}
                                                                    required
                                                                />
                                                            </div>
                                                        </div>
                                                    )}

                                                    <Button
                                                        onClick={getShippingRates}
                                                        disabled={loading || !selectedCarrier}
                                                        className="w-full"
                                                    >
                                                        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                                        Get Shipping Rates
                                                    </Button>

                                                    <div className="pt-2 border-t mt-4 flex justify-center">
                                                        <Button 
                                                            variant="ghost" 
                                                            size="sm" 
                                                            className="text-xs text-muted-foreground"
                                                            onClick={() => setIsManualMode(true)}
                                                        >
                                                            Link existing shipment manually
                                                        </Button>
                                                    </div>
                                                </>
                                            )}
                                        </CardContent>
                                    </Card>
                                </div>
                            )
                        )}

                {step === 'rates' && (
                    <div className="space-y-4">
                        <Card>
                            <CardHeader>
                                <CardTitle className="flex items-center gap-2">
                                    <Badge>{selectedCarrier}</Badge>
                                    Select Service
                                </CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-4">
                                {rates.length > 0 ? (
                                    <>
                                        <div className="space-y-2">
                                            {rates.map((rate, index) => (
                                                <div
                                                    key={index}
                                                    className={`p-4 border rounded-lg cursor-pointer transition-colors ${selectedService === rate.serviceCode
                                                        ? 'border-primary bg-primary/5'
                                                        : 'hover:border-primary/50'
                                                        }`}
                                                    onClick={() => setSelectedService(rate.serviceCode)}
                                                >
                                                    <div className="flex justify-between items-center">
                                                        <div>
                                                            <p className="font-medium">{rate.serviceName}</p>
                                                            {rate.estimatedDays && (
                                                                <p className="text-sm text-muted-foreground">
                                                                    Est: {rate.estimatedDays}
                                                                </p>
                                                            )}
                                                        </div>
                                                        <p className="text-lg font-bold">
                                                            ${rate.cost.toFixed(2)}
                                                        </p>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                        <Button
                                            onClick={createShippingLabel}
                                            disabled={loading || !selectedService}
                                            className="w-full"
                                        >
                                            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                            Create Shipping Label
                                        </Button>
                                    </>
                                ) : (
                                    <p className="text-sm text-muted-foreground">
                                        No rates available. Please try again.
                                    </p>
                                )}
                            </CardContent>
                        </Card>
                    </div>
                )}

                {step === 'pickup' && (
                    <div className="space-y-4">
                        {labelUrl && (
                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex items-center gap-2">
                                        <Package className="h-5 w-5" />
                                        Label Created
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="space-y-4">
                                    <div className="p-4 bg-green-50 border border-green-200 rounded-lg">
                                        <div className="font-semibold flex items-center gap-2">
                                            <Badge>{selectedCarrier}</Badge>
                                            Tracking: {trackingNumber}
                                        </div>
                                    </div>
                                    <Button onClick={downloadLabel} variant="outline" className="w-full">
                                        <Download className="mr-2 h-4 w-4" />
                                        Download Label & Print
                                    </Button>
                                </CardContent>
                            </Card>
                        )}

                        <Card>
                            <CardHeader>
                                <CardTitle className="flex items-center gap-2">
                                    <Truck className="h-5 w-5" />
                                    {pickupConfirmation ? "Pickup Scheduled" : "Schedule Pickup (Optional)"}
                                </CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-4">
                                {pickupConfirmation ? (
                                    <div className="p-4 bg-green-50 border border-green-200 rounded-lg space-y-3">
                                        <div className="font-semibold text-green-800 flex items-center gap-2">
                                            <Calendar className="h-4 w-4" />
                                            Pickup Confirmed
                                        </div>
                                        <div className="grid grid-cols-2 gap-2 text-sm text-green-700">
                                            <div><span className="font-semibold">Confirmation:</span> {pickupConfirmation}</div>
                                            <div><span className="font-semibold">Date:</span> {formatDisplayDate(pickupDate)}</div>
                                            <div><span className="font-semibold">Ready Time:</span> {formatDisplayTime(pickupReadyTime)}</div>
                                            <div><span className="font-semibold">Close Time:</span> {formatDisplayTime(pickupCloseTime)}</div>
                                        </div>
                                        <div className="pt-2 flex flex-col gap-2">
                                            <Button
                                                onClick={cancelPickup}
                                                variant="destructive"
                                                disabled={loading}
                                                className="w-full"
                                            >
                                                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                                Cancel Pickup
                                            </Button>
                                            <Button onClick={() => onOpenChange(false)} variant="outline" className="w-full bg-white hover:bg-green-50 border-green-200">
                                                Close
                                            </Button>
                                        </div>
                                    </div>
                                ) : (
                                    <>
                                        <div>
                                            <Label>Pickup Date</Label>
                                            <Input
                                                type="date"
                                                value={pickupDate}
                                                onChange={(e) => setPickupDate(e.target.value)}
                                                min={new Date().toISOString().split('T')[0]}
                                            />
                                        </div>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div>
                                                <Label>Ready Time</Label>
                                                <Input
                                                    type="time"
                                                    value={pickupReadyTime}
                                                    onChange={(e) => setPickupReadyTime(e.target.value)}
                                                />
                                            </div>
                                            <div>
                                                <Label>Close Time</Label>
                                                <Input
                                                    type="time"
                                                    value={pickupCloseTime}
                                                    onChange={(e) => setPickupCloseTime(e.target.value)}
                                                />
                                            </div>
                                        </div>
                                        <div className="space-y-2">
                                            <Label>Package Location</Label>
                                            <Select value={pickupLocation} onValueChange={setPickupLocation}>
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Where are the packages?" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    <SelectItem value="FRONT">Front (Reception / Front Door)</SelectItem>
                                                    <SelectItem value="REAR">Rear (Back / Loading Dock)</SelectItem>
                                                    <SelectItem value="SIDE">Side Entrance</SelectItem>
                                                    <SelectItem value="NONE">None / Specified in Instructions</SelectItem>
                                                </SelectContent>
                                            </Select>
                                        </div>
                                        <div className="space-y-2">
                                            <Label>Additional Instructions (e.g., Gate Code)</Label>
                                            <Input
                                                value={pickupInstructions}
                                                onChange={(e) => setPickupInstructions(e.target.value)}
                                                placeholder="Enter instructions for the driver..."
                                            />
                                        </div>
                                        {eligibleShipments.length > 0 && (
                                            <div className="space-y-2 border-t pt-4">
                                                <Label className="text-sm font-semibold">Include Other Packages Ready for {selectedCarrier}</Label>
                                                <p className="text-xs text-muted-foreground">Select other packages to schedule under this same pickup request.</p>
                                                <div className="space-y-2 max-h-[150px] overflow-y-auto border rounded-md p-3 bg-muted/20">
                                                    {eligibleShipments.map((s) => {
                                                        const isChecked = selectedExtraShipmentIds.includes(s.id);
                                                        return (
                                                            <div key={s.id} className="flex items-center space-x-2 text-sm">
                                                                <input
                                                                    type="checkbox"
                                                                    id={`extra-ship-${s.id}`}
                                                                    checked={isChecked}
                                                                    onChange={(e) => {
                                                                        if (e.target.checked) {
                                                                            setSelectedExtraShipmentIds([...selectedExtraShipmentIds, s.id]);
                                                                        } else {
                                                                            setSelectedExtraShipmentIds(selectedExtraShipmentIds.filter(id => id !== s.id));
                                                                        }
                                                                    }}
                                                                    className="rounded border-gray-300 text-primary focus:ring-primary h-4 w-4"
                                                                />
                                                                <label htmlFor={`extra-ship-${s.id}`} className="flex-1 cursor-pointer select-none">
                                                                    <span className="font-medium">Order #{s.order_id?.slice(0, 8)}</span>
                                                                    <span className="text-muted-foreground ml-2">({s.tracking_number?.slice(-8) || s.id.slice(0, 8)})</span>
                                                                    <span className="text-primary ml-2 font-medium">{s.weight} lbs</span>
                                                                </label>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                                <div className="text-xs flex justify-between px-1 text-muted-foreground pb-2">
                                                    <span>Total Packages: <strong className="text-foreground">{getComputedPackageCount()}</strong></span>
                                                    <span>Total Weight: <strong className="text-foreground">{getComputedTotalWeight()} lbs</strong></span>
                                                </div>
                                            </div>
                                        )}
                                        <Button onClick={schedulePickup} disabled={loading} className="w-full">
                                            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                            <Calendar className="mr-2 h-4 w-4" />
                                            Schedule Pickup
                                        </Button>
                                        <Button onClick={() => onOpenChange(false)} variant="outline" className="w-full">
                                            Skip & Close
                                        </Button>
                                    </>
                                )}
                            </CardContent>
                        </Card>

                        {/* Additional Actions for existing shipments */}
                        {shipmentId && (
                            <Card>
                                <CardHeader>
                                    <CardTitle>Shipment Actions</CardTitle>
                                </CardHeader>
                                <CardContent className="space-y-3">
                                    <Button
                                        onClick={trackShipment}
                                        variant="secondary"
                                        className="w-full"
                                        disabled={loading}
                                    >
                                        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                        Track Shipment
                                    </Button>

                                    <Button
                                        onClick={cancelShipment}
                                        variant="destructive"
                                        className="w-full"
                                        disabled={loading}
                                    >
                                        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                        Cancel Shipment
                                    </Button>
                                </CardContent>
                            </Card>
                        )}
                    </div>
                )}
                    </>
                )}
            </DialogContent>
        </Dialog>
        <TrackingDialog
            open={trackingOpen}
            onOpenChange={setTrackingOpen}
            trackingNumber={trackingNumber}
            carrier={selectedCarrier}
            shipmentId={shipmentId}
            onSuccess={onSuccess}
        />
        </>
    );
};
