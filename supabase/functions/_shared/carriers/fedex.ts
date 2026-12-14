
import { ICarrier } from "./types.ts";

// FedEx Carrier Implementation
// Documentation: https://developer.fedex.com/api/en-us/home.html
// Note: Meter Number is optional in modern FedEx REST API (not required for most operations)

export class FedExCarrier implements ICarrier {
    private settings: any;
    private apiUrl: string;

    constructor(settings: any) {
        this.settings = settings;
        const configuredUrl = (settings.api_url || "").trim().replace(/\/+$/, "");
        if (configuredUrl) {
            this.apiUrl = configuredUrl;
        } else {
            this.apiUrl = settings.is_production
                ? "https://apis.fedex.com"
                : "https://apis-sandbox.fedex.com";
        }
    }

    private getBusinessShipDate(): string {
        // Use Eastern Time date and bump Saturday/Sunday to Monday so FedEx 2Day/Overnight quotes never fail on weekends
        const now = new Date();
        const etDateStr = now.toLocaleDateString("en-CA", { timeZone: "America/New_York" }); // YYYY-MM-DD
        const date = new Date(`${etDateStr}T12:00:00Z`);
        const day = date.getUTCDay();
        if (day === 6) {
            date.setUTCDate(date.getUTCDate() + 2);
        } else if (day === 0) {
            date.setUTCDate(date.getUTCDate() + 1);
        }
        return date.toISOString().split("T")[0];
    }

    private inferCarrierCode(serviceCode?: string): "FDXE" | "FDXG" {
        const codeToCheck = (serviceCode || this.settings.default_service_code || "").toUpperCase();
        if (
            codeToCheck === "FEDEX_GROUND" ||
            codeToCheck === "FDXG" ||
            codeToCheck === "GROUND_HOME_DELIVERY" ||
            codeToCheck === "FEDEX_HOME_DELIVERY" ||
            codeToCheck.includes("GROUND")
        ) {
            return "FDXG";
        }
        return "FDXE";
    }

    private normalizeServiceType(serviceCode?: string): string {
        const raw = (serviceCode || this.settings.default_service_code || "FEDEX_2_DAY").trim().toUpperCase();
        if (raw === "FDXG") return "FEDEX_GROUND";
        if (raw === "FDXE") return "FEDEX_2_DAY";
        return raw || "FEDEX_2_DAY";
    }

    private arrayBufferToBase64(buffer: ArrayBuffer): string {
        const bytes = new Uint8Array(buffer);
        const chunkSize = 0x8000;
        let binary = "";
        for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
        }
        return btoa(binary);
    }

    private async getToken(purpose: 'ship' | 'track' = 'ship'): Promise<string> {
        // FedEx uses OAuth 2.0
        // Check if we have specific tracking credentials and if the purpose is tracking
        let clientId = this.settings.client_id?.trim();
        let clientSecret = this.settings.client_secret?.trim();

        if (purpose === 'track' && this.settings.tracking_client_id && this.settings.tracking_client_secret) {
            console.log("Using FedEx Tracking Credentials");
            clientId = this.settings.tracking_client_id?.trim();
            clientSecret = this.settings.tracking_client_secret?.trim();
        }

        console.log(`FedEx OAuth Request (${purpose}):`);
        console.log("- API URL:", this.apiUrl);
        // Show first 10 chars of client ID if present
        console.log("- Client ID:", clientId ? `${clientId.substring(0, 10)}...` : "MISSING");
        console.log("- Client Secret:", clientSecret ? "Present (hidden)" : "MISSING");

        const response = await fetch(`${this.apiUrl}/oauth/token`, {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
                grant_type: "client_credentials",
                client_id: clientId,
                client_secret: clientSecret,
            }).toString(),
        });

        if (!response.ok) {
            const errorText = await response.text();
            console.error(`FedEx OAuth error (${purpose}):`, errorText);
            console.error("Request details:", {
                url: `${this.apiUrl}/oauth/token`,
                client_id_length: clientId?.length,
                client_secret_length: clientSecret?.length,
            });
            throw new Error(`Failed to get FedEx OAuth token: ${errorText}`);
        }

        const data = await response.json();
        console.log(`FedEx OAuth success (${purpose}) - token received`);
        return data.access_token;
    }

    async getRates(shipment: any) {
        const token = await this.getToken('ship');
        const shipDate = this.getBusinessShipDate();

        const requestBody = {
            accountNumber: {
                value: this.settings.account_number?.trim(),
            },
            rateRequestControlParameters: {
                returnTransitTimes: true,
            },
            requestedShipment: {
                shipDatestamp: shipDate,
                shipper: {
                    address: this.formatAddress(shipment.shipper),
                },
                recipient: {
                    address: this.formatAddress(shipment.recipient),
                },
                pickupType: "USE_SCHEDULED_PICKUP",
                packagingType: "YOUR_PACKAGING",
                rateRequestType: ["ACCOUNT", "LIST"],
                requestedPackageLineItems: shipment.packages.map((pkg: any) => ({
                    weight: {
                        units: "LB",
                        value: Math.max(0.1, Number(pkg.weight) || 1),
                    },
                    dimensions: {
                        length: Math.max(1, Math.round(Number(pkg.length) || 6)),
                        width: Math.max(1, Math.round(Number(pkg.width) || 4)),
                        height: Math.max(1, Math.round(Number(pkg.height) || 4)),
                        units: "IN",
                    },
                })),
            },
        };
        console.log("FedEx Request Body:", requestBody);

        const response = await fetch(`${this.apiUrl}/rate/v1/rates/quotes`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${token}`,
                "X-locale": "en_US",
            },
            body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
            let errorMessage = await response.text();
            try {
                const errorJson = JSON.parse(errorMessage);
                if (errorJson.errors && Array.isArray(errorJson.errors)) {
                    errorMessage = errorJson.errors.map((e: any) => `${e.code}: ${e.message}`).join("; ");
                }
            } catch (e) {
                // Keep raw text if not JSON
            }
            console.error("FedEx Rating API error:", errorMessage);
            throw new Error(`FedEx Rating API error: ${errorMessage}`);
        }

        const data = await response.json();
        const rateReplyDetails = data.output?.rateReplyDetails || [];

        // Helpers
        const formatDate = (dateStr: string) => {
            const date = new Date(dateStr);
            const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
            const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            return `${days[date.getDay()]}, ${months[date.getMonth()]} ${date.getDate()}`;
        };

        const calculateDays = (start: string, end: string) => {
            const startDate = new Date(start.split('T')[0]);
            const endDate = new Date(end.split('T')[0]);
            const diff = endDate.getTime() - startDate.getTime();
            return Math.max(1, Math.ceil(diff / (1000 * 60 * 60 * 24)));
        };

        return {
            success: true,
            rates: rateReplyDetails.map((rate: any) => {
                // Try to find the best delivery estimate
                // Try to find the best delivery estimate
                let estimate = "N/A";
                let targetDateStr = rate.deliveryTimestamp;

                // Fallback to dayFormat if deliveryTimestamp is missing
                if (!targetDateStr && rate.commit?.dateDetail?.dayFormat) {
                    // Check if dayFormat is an ISO string or date-like
                    if (rate.commit.dateDetail.dayFormat.includes("T") || rate.commit.dateDetail.dayFormat.includes("-")) {
                        targetDateStr = rate.commit.dateDetail.dayFormat;
                    } else {
                        // It might just be "Monday", use it directly if we can't parse it as a date later
                        estimate = rate.commit.dateDetail.dayFormat;
                    }
                }

                if (targetDateStr) {
                    try {
                        const days = calculateDays(shipDate, targetDateStr);
                        const dayLabel = days === 1 ? "day" : "days";
                        estimate = `${formatDate(targetDateStr)} (${days} ${dayLabel})`;
                    } catch (e) {
                        // Fallback if parsing fails
                        console.error("Date parsing error", e);
                        if (rate.commit?.dateDetail?.dayFormat) estimate = rate.commit.dateDetail.dayFormat;
                    }
                }
                // 3. Try Transit Time Enum (e.g. TWO_DAYS) -> Convert to human readable
                else if (estimate === "N/A" && rate.operationalDetail?.transitTime) {
                    const transit = rate.operationalDetail.transitTime;
                    switch (transit) {
                        case 'ONE_DAY': estimate = "1 Day"; break;
                        case 'TWO_DAYS': estimate = "2 Days"; break;
                        case 'THREE_DAYS': estimate = "3 Days"; break;
                        case 'FOUR_DAYS': estimate = "4 Days"; break;
                        case 'FIVE_DAYS': estimate = "5 Days"; break;
                        case 'SIX_DAYS': estimate = "6 Days"; break;
                        case 'SEVEN_DAYS': estimate = "7 Days"; break;
                        default: estimate = transit.replace('_', ' ').toLowerCase();
                    }
                }

                const ratedDetails = rate.ratedShipmentDetails || [];
                const preferredDetail =
                    ratedDetails.find((d: any) => d.rateType === "ACCOUNT") ||
                    ratedDetails.find((d: any) => d.rateType === "LIST") ||
                    ratedDetails[0];

                return {
                    serviceCode: rate.serviceType,
                    serviceName: this.getServiceName(rate.serviceType),
                    cost: parseFloat(
                        preferredDetail?.totalNetCharge ??
                        preferredDetail?.totalNetFedExCharge ??
                        "0"
                    ),
                    currency: preferredDetail?.currency || "USD",
                    estimatedDays: estimate,
                };
            }),
            rawResponse: data,
        };
    }

    async createShipment(shipment: any) {
        const token = await this.getToken('ship');

        const requestBody = {
            labelResponseOptions: "URL_ONLY",
            requestedShipment: {
                shipper: {
                    contact: {
                        personName: this.settings.shipper_name || shipment.shipper.name,
                        phoneNumber: this.settings.shipper_phone || "0000000000",
                        companyName: this.settings.shipper_name || shipment.shipper.name,
                    },
                    address: this.formatAddress(this.settings.shipper_address || shipment.shipper),
                },
                recipients: [
                    {
                        contact: {
                            personName: shipment.recipient.name,
                            phoneNumber: shipment.recipient.phone || "0000000000",
                        },
                        address: this.formatAddress(shipment.recipient),
                    },
                ],
                shipDatestamp: this.getBusinessShipDate(),
                serviceType: this.normalizeServiceType(shipment.serviceCode),
                packagingType: "YOUR_PACKAGING",
                pickupType: "USE_SCHEDULED_PICKUP",
                blockInsightVisibility: false,
                shippingChargesPayment: {
                    paymentType: "SENDER",
                },
                labelSpecification: {
                    imageType: "PDF",
                    labelStockType: "PAPER_4X6",
                },
                requestedPackageLineItems: shipment.packages.map((pkg: any) => ({
                    weight: {
                        units: "LB",
                        value: Math.max(0.1, Number(pkg.weight) || 1),
                    },
                    dimensions: {
                        length: Math.max(1, Math.round(Number(pkg.length) || 6)),
                        width: Math.max(1, Math.round(Number(pkg.width) || 4)),
                        height: Math.max(1, Math.round(Number(pkg.height) || 4)),
                        units: "IN",
                    },
                })),
            },
            accountNumber: {
                value: this.settings.account_number?.trim(),
            },
        };

        const response = await fetch(`${this.apiUrl}/ship/v1/shipments`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${token}`,
                "X-locale": "en_US",
            },
            body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
            let errorMessage = await response.text();
            try {
                const errorJson = JSON.parse(errorMessage);
                if (errorJson.errors && Array.isArray(errorJson.errors)) {
                    errorMessage = errorJson.errors.map((e: any) => `${e.code}: ${e.message}`).join("; ");
                }
            } catch (e) {
                // Keep raw text if not JSON
            }
            console.error("FedEx Shipping API error:", errorMessage);
            throw new Error(`FedEx Shipping API error: ${errorMessage}`);
        }

        const data = await response.json();
        const output = data.output?.transactionShipments?.[0];

        if (!output) {
            throw new Error("No shipment results returned from FedEx");
        }

        const trackingNumber = output.pieceResponses?.[0]?.trackingNumber;
        const labelUrl = output.pieceResponses?.[0]?.packageDocuments?.[0]?.url;

        // Download the label PDF from URL and convert to base64 safely in chunks
        let labelData = "";
        if (labelUrl) {
            try {
                const labelResponse = await fetch(labelUrl);
                const labelBlob = await labelResponse.arrayBuffer();
                labelData = this.arrayBufferToBase64(labelBlob);
            } catch (error) {
                console.error("Error downloading FedEx label:", error);
            }
        }

        const resolvedServiceType = this.normalizeServiceType(shipment.serviceCode);

        return {
            success: true,
            trackingNumber,
            trackingUrl: `https://www.fedex.com/fedextrack/?trknbr=${trackingNumber}`,
            labelData,
            labelUrl,
            labelFormat: "PDF",
            serviceName: this.getServiceName(resolvedServiceType),
            cost: parseFloat(output.completedShipmentDetail?.shipmentRating?.shipmentRateDetails?.[0]?.totalNetFreight || "0"),
            totalCost: parseFloat(output.completedShipmentDetail?.shipmentRating?.shipmentRateDetails?.[0]?.totalNetCharge || "0"),
            rawResponse: data,
        };
    }

    private formatCloseTime(closeTime?: string): string {
        if (!closeTime) return "17:00:00";
        const trimmed = String(closeTime).trim();
        // Handle ISO datetime like "2026-12-15T17:00:00-05:00" -> "17:00:00"
        const isoMatch = trimmed.match(/T(\d{2}:\d{2}(?::\d{2})?)/);
        if (isoMatch) {
            return isoMatch[1].length === 5 ? `${isoMatch[1]}:00` : isoMatch[1];
        }
        // Handle "HH:mm" or "HH:mm:ss"
        const timeMatch = trimmed.match(/^(\d{2}:\d{2})(?::(\d{2}))?$/);
        if (timeMatch) {
            return `${timeMatch[1]}:${timeMatch[2] || "00"}`;
        }
        return "17:00:00";
    }

    private formatReadyTimestamp(readyTime?: string, fallbackDate?: string): string {
        if (readyTime) {
            const parsed = new Date(readyTime);
            if (!isNaN(parsed.getTime())) {
                return parsed.toISOString().replace(/\.\d{3}Z$/, "Z");
            }
            // If already YYYY-MM-DDTHH:mm:ss without timezone, return as-is
            if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(readyTime)) {
                return readyTime;
            }
        }
        const datePart = fallbackDate && /^\d{4}-\d{2}-\d{2}$/.test(fallbackDate)
            ? fallbackDate
            : this.getBusinessShipDate();
        return `${datePart}T14:00:00Z`;
    }

    async schedulePickup(pickup: any) {
        const token = await this.getToken('ship');

        const inferredCarrierCode = this.inferCarrierCode(
            pickup.serviceCode || pickup.shipmentData?.service_code
        );

        const rawPhone = String(pickup.phone || this.settings.shipper_phone || "0000000000").replace(/\D/g, "");
        const cleanPhone = rawPhone.length >= 10 ? rawPhone.slice(-10) : "0000000000";

        const normalizedDate = pickup.date && /^\d{8}$/.test(String(pickup.date))
            ? `${String(pickup.date).slice(0, 4)}-${String(pickup.date).slice(4, 6)}-${String(pickup.date).slice(6, 8)}`
            : pickup.date;

        const readyDateTimestamp = this.formatReadyTimestamp(pickup.readyTime, normalizedDate);
        const customerCloseTime = this.formatCloseTime(pickup.closeTime);
        const pickupDateType = this.isFutureDate(pickup.readyTime || normalizedDate || readyDateTimestamp)
            ? "FUTURE_DAY"
            : "SAME_DAY";

        const totalWeightVal = Math.max(1, Number(Number(pickup.totalWeight || 1).toFixed(2)));
        const packageCountVal = Math.max(1, Math.round(Number(pickup.packageCount || 1)));

        const requestBody: Record<string, any> = {
            associatedAccountNumber: {
                value: this.settings.account_number?.trim(),
            },
            originDetail: {
                pickupAddressType: "OTHER",
                pickupLocation: {
                    contact: {
                        personName: pickup.contactName || this.settings.shipper_name || "Shipping Department",
                        phoneNumber: cleanPhone,
                        companyName: pickup.companyName || this.settings.shipper_name || "Liv Well Research Labs",
                    },
                    address: this.formatAddress(pickup.address || this.settings.shipper_address),
                },
                packageLocation: pickup.packageLocation || "FRONT",
                readyDateTimestamp,
                customerCloseTime,
                pickupDateType,
            },
            carrierCode: inferredCarrierCode,
            packageCount: packageCountVal,
            totalWeight: {
                units: "LB",
                value: totalWeightVal,
            },
            ...(pickup.instructions ? { remarks: String(pickup.instructions).slice(0, 60) } : {}),
        };

        console.log("FedEx Pickup Request:", JSON.stringify(requestBody));

        const response = await fetch(`${this.apiUrl}/pickup/v1/pickups`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${token}`,
                "X-locale": "en_US",
            },
            body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
            let errorMessage = await response.text();
            try {
                const errorJson = JSON.parse(errorMessage);
                if (errorJson.errors && Array.isArray(errorJson.errors)) {
                    errorMessage = errorJson.errors.map((e: any) => `${e.code}: ${e.message}`).join("; ");
                }
            } catch (e) {
                // Keep raw text if not JSON
            }
            console.error("FedEx Pickup API error:", errorMessage);
            throw new Error(`FedEx Pickup API error: ${errorMessage}`);
        }

        const data = await response.json();
        const confirmationCode = data.output?.pickupConfirmationCode;

        return {
            success: true,
            confirmationNumber: confirmationCode !== undefined && confirmationCode !== null
                ? String(confirmationCode)
                : "",
            location: data.output?.location || undefined,
            carrierCode: inferredCarrierCode,
            rawResponse: data,
        };
    }

    async trackShipment(trackingNumber: string) {
        const token = await this.getToken('track');

        const requestBody = {
            includeDetailedScans: true,
            trackingInfo: [
                {
                    trackingNumberInfo: {
                        trackingNumber,
                    },
                },
            ],
        };

        const response = await fetch(`${this.apiUrl}/track/v1/trackingnumbers`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${token}`,
                "X-locale": "en_US",
            },
            body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
            let errorMessage = await response.text();
            try {
                const errorJson = JSON.parse(errorMessage);
                if (errorJson.errors && Array.isArray(errorJson.errors)) {
                    errorMessage = errorJson.errors.map((e: any) => `${e.code}: ${e.message}`).join("; ");
                }
            } catch (e) {
                // Keep raw text if not JSON
            }
            console.error("FedEx Tracking API error:", errorMessage);
            throw new Error(`FedEx Tracking API error: ${errorMessage}`);
        }

        const data = await response.json();
        const trackingInfo = data.output?.completeTrackResults?.[0]?.trackResults?.[0];

        return {
            success: true,
            status: this.mapTrackingStatus(trackingInfo?.latestStatusDetail?.statusByLocale),
            deliveredAt: trackingInfo?.dateAndTimes?.find((d: any) => d.type === "ACTUAL_DELIVERY")?.dateTime,
            events: trackingInfo?.scanEvents || [],
            rawResponse: data,
        };
    }

    async cancelShipment(trackingNumber: string) {
        const token = await this.getToken('ship');

        const requestBody = {
            accountNumber: {
                value: this.settings.account_number,
            },
            trackingNumber,
            deletionControl: "DELETE_ALL_PACKAGES",
        };

        const response = await fetch(`${this.apiUrl}/ship/v1/shipments/cancel`, {
            method: "PUT",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${token}`,
                "X-locale": "en_US",
            },
            body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
            let errorMessage = await response.text();
            try {
                const errorJson = JSON.parse(errorMessage);
                if (errorJson.errors && Array.isArray(errorJson.errors)) {
                    errorMessage = errorJson.errors.map((e: any) => `${e.code}: ${e.message}`).join("; ");
                }
            } catch (e) {
                // Keep raw text if not JSON
            }
            console.error("FedEx Cancel Shipment error:", errorMessage);
            throw new Error(`FedEx Cancel Shipment error: ${errorMessage}`);
        }

        const data = await response.json();

        return {
            success: true,
            rawResponse: data,
        };
    }

    async cancelPickup(confirmationNumber: string, scheduledDate?: string, serviceCode?: string, location?: string) {
        const token = await this.getToken('ship');

        // Formatted date YYYY-MM-DD
        let formattedDate = scheduledDate;
        if (scheduledDate && scheduledDate.length === 8 && !scheduledDate.includes("-")) {
            // Convert YYYYMMDD to YYYY-MM-DD
            formattedDate = `${scheduledDate.substring(0, 4)}-${scheduledDate.substring(4, 6)}-${scheduledDate.substring(6, 8)}`;
        } else if (scheduledDate && scheduledDate.includes("T")) {
            formattedDate = scheduledDate.split("T")[0];
        }

        // Determine carrier code (FDXE vs FDXG)
        const carrierCode = this.inferCarrierCode(serviceCode);
        console.log(`Cancelling Pickup - Service: ${serviceCode || this.settings.default_service_code}, Inferred Carrier: ${carrierCode}`);

        const requestBody: Record<string, any> = {
            associatedAccountNumber: {
                value: this.settings.account_number?.trim()
            },
            pickupConfirmationCode: String(confirmationNumber).trim(),
            scheduledDate: formattedDate,
            carrierCode: carrierCode,
            ...(location ? { location } : {}),
        };

        console.log("Cancel Pickup Request:", requestBody);

        const response = await fetch(`${this.apiUrl}/pickup/v1/pickups/cancel`, {
            method: "PUT",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${token}`,
                "X-locale": "en_US",
            },
            body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
            let errorMessage = await response.text();
            try {
                const errorJson = JSON.parse(errorMessage);
                if (errorJson.errors && Array.isArray(errorJson.errors)) {
                    errorMessage = errorJson.errors.map((e: any) => `${e.code}: ${e.message}`).join("; ");
                }
            } catch (e) {
                // Keep raw text if not JSON
            }
            console.error("FedEx Cancel Pickup error:", errorMessage);
            throw new Error(`FedEx Cancel Pickup error: ${errorMessage}`);
        }

        const data = await response.json();

        return {
            success: true,
            rawResponse: data,
        };
    }

    private formatAddress(address: any) {
        const addr = address?.address || address || {};
        const line1 = String(addr.line1 || addr.address_line1 || addr.street1 || "").trim();
        const line2 = String(addr.line2 || addr.address_line2 || addr.street2 || "").trim();
        const streetLines = line2 ? [line1, line2] : [line1];

        return {
            streetLines,
            city: String(addr.city || "").trim(),
            stateOrProvinceCode: String(addr.state || addr.state_code || "").trim().toUpperCase(),
            postalCode: String(addr.postal_code || addr.zip || "").trim(),
            countryCode: String(addr.country || addr.country_code || "US").trim().toUpperCase() || "US",
            residential: Boolean(addr.residential ?? false),
        };
    }

    private mapTrackingStatus(statusDescription: string): string {
        if (!statusDescription) return "unknown";

        const lower = statusDescription.toLowerCase();
        if (lower.includes("delivered")) return "delivered";
        if (lower.includes("out for delivery")) return "out_for_delivery";
        if (lower.includes("in transit")) return "in_transit";
        if (lower.includes("picked up")) return "picked_up";
        if (lower.includes("exception")) return "exception";

        return "in_transit";
    }

    private getServiceName(code: string): string {
        const services: Record<string, string> = {
            "FEDEX_GROUND": "FedEx Ground",
            "GROUND_HOME_DELIVERY": "FedEx Home Delivery",
            "FEDEX_HOME_DELIVERY": "FedEx Home Delivery",
            "FEDEX_2_DAY": "FedEx 2Day",
            "FEDEX_2_DAY_AM": "FedEx 2Day A.M.",
            "FEDEX_EXPRESS_SAVER": "FedEx Express Saver",
            "STANDARD_OVERNIGHT": "FedEx Standard Overnight",
            "PRIORITY_OVERNIGHT": "FedEx Priority Overnight",
            "FIRST_OVERNIGHT": "FedEx First Overnight",
            "FEDEX_1_DAY_FREIGHT": "FedEx 1Day Freight",
            "FEDEX_2_DAY_FREIGHT": "FedEx 2Day Freight",
            "FEDEX_3_DAY_FREIGHT": "FedEx 3Day Freight",
            "INTERNATIONAL_ECONOMY": "FedEx International Economy",
            "INTERNATIONAL_PRIORITY": "FedEx International Priority",
        };
        return services[code] || code;
    }
    private isFutureDate(readyTime: string): boolean {
        try {
            // Compare pickup date against today's date in Eastern Time (America/New_York)
            const pickupDateStr = readyTime.split('T')[0];
            const todayET = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
            return pickupDateStr > todayET;
        } catch (e) {
            return false;
        }
    }

    async validateAddress(address: any) {
        try {
            const token = await this.getToken('ship');
            const formatted = this.formatAddress(address);

            const requestBody = {
                inEffectAsOfTimestamp: new Date().toISOString().split("T")[0],
                validateAddressControlParameters: {
                    includeResolutionTokens: true,
                },
                addressesToValidate: [
                    {
                        address: {
                            streetLines: formatted.streetLines,
                            city: formatted.city,
                            stateOrProvinceCode: formatted.stateOrProvinceCode,
                            postalCode: formatted.postalCode,
                            countryCode: formatted.countryCode,
                        },
                    },
                ],
            };

            const response = await fetch(`${this.apiUrl}/address/v1/addresses/resolve`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`,
                    "X-locale": "en_US",
                },
                body: JSON.stringify(requestBody),
            });

            if (!response.ok) {
                const errText = await response.text();
                console.warn("FedEx Address Validation API unavailable or rejected:", errText);
                return {
                    valid: true,
                    validation_value: "valid",
                    suggestions: [],
                    changed_attributes: [],
                    note: "FedEx address validation not enabled on project; skipping.",
                };
            }

            const data = await response.json();
            const resolved = data.output?.resolvedAddresses?.[0];
            if (!resolved) {
                return {
                    valid: true,
                    validation_value: "valid",
                    suggestions: [],
                    changed_attributes: [],
                };
            }

            const attrs = resolved.attributes || {};
            const dpv = attrs.DPV === "true" || attrs.DPV === true;
            const resolvedFlag = attrs.Resolved === "true" || attrs.Resolved === true;
            const isValid = dpv || resolvedFlag;

            const suggestedLine1 = resolved.streetLinesToken?.[0] || formatted.streetLines[0];
            const suggestedLine2 = resolved.streetLinesToken?.[1] || formatted.streetLines[1] || "";
            const suggestedCity = resolved.city || formatted.city;
            const suggestedState = resolved.stateOrProvinceCode || formatted.stateOrProvinceCode;
            const suggestedPostal = resolved.postalCode || formatted.postalCode;

            const changedAttributes: string[] = [];
            if (suggestedLine1.toUpperCase() !== (formatted.streetLines[0] || "").toUpperCase()) {
                changedAttributes.push("street1");
            }
            if (suggestedCity.toUpperCase() !== formatted.city.toUpperCase()) {
                changedAttributes.push("city");
            }
            if (suggestedState.toUpperCase() !== formatted.stateOrProvinceCode.toUpperCase()) {
                changedAttributes.push("state");
            }
            if (suggestedPostal.slice(0, 5) !== formatted.postalCode.slice(0, 5)) {
                changedAttributes.push("zip");
            }

            const suggestion = {
                line1: suggestedLine1,
                line2: suggestedLine2,
                city: suggestedCity,
                state: suggestedState,
                postal_code: suggestedPostal,
                country: resolved.countryCode || formatted.countryCode || "US",
            };

            return {
                valid: isValid,
                validation_value: !isValid
                    ? "invalid"
                    : changedAttributes.length > 0
                    ? "partially_valid"
                    : "valid",
                suggestions: [suggestion],
                changed_attributes: changedAttributes,
                classification: resolved.classification,
            };
        } catch (err: any) {
            console.warn("FedEx validateAddress error (non-blocking):", err?.message || err);
            return {
                valid: true,
                validation_value: "valid",
                suggestions: [],
                changed_attributes: [],
                note: "FedEx address validation skipped due to error.",
            };
        }
    }
}
