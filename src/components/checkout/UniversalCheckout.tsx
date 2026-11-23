import { useState, useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { toast } from "sonner";
import { Loader2, AlertTriangle, CreditCard as CardIcon, ShieldCheck, CheckCircle2, Lock, Eye, EyeOff, User, LogIn, UserPlus, LogOut } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useCart } from "@/contexts/CartContext";
import { trackFunnelStep } from "@/utils/sessionTracker";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PaymentForm, CreditCard as SquareCreditCard } from "react-square-web-payments-sdk";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import { Link, useNavigate } from "react-router-dom";
import { DEFAULT_PAYMENT_SETTINGS, PaymentGatewayProvider, PaymentGatewaysSettings } from "@/config/paymentGateways";
import { SmartCreditCardForm } from "./SmartCreditCardForm";
import { TagadaCheckout } from "./TagadaCheckout";
import { VeyraCheckout } from "./VeyraCheckout";
import { ThixCheckout } from "./ThixCheckout";
import { P2PPaymentDisplay } from "./P2PPaymentDisplay";
import { UploadPaymentProofDialog } from "./UploadPaymentProofDialog";



interface UniversalCheckoutProps {
    amount: number;
    shippingCost: number;
    shippingService: string;
    shippingServiceCode?: string;
    shippingCarrier?: string;
    estimatedDays?: number;
    tax: number;
    onAddressChange?: (address: any) => void;
    externalAddress?: any;
    isCalculating?: boolean;
    hideAddress?: boolean;
    hideShipping?: boolean;
    hidePayment?: boolean;
    appliedDiscounts?: any[];
    freeGiftItems?: { productId: string; variantId: string; quantity: number }[];
}

// -------------------------------------------------------------
// Stripe Embedded Form Component (Matches button style)
// -------------------------------------------------------------
interface StripeFormInnerProps {
    amount: number;
    loading: boolean;
    setLoading: (l: boolean) => void;
    isCalculating?: boolean;
    shippingService: string;
    shippingCost: number;
    requireResearchAck: boolean;
    ackResearch: boolean;
    ackTerms: boolean;
    researchStatus?: string;
    onSuccess: (intentId: string) => Promise<void>;
}

const StripeFormInner = ({
    amount,
    loading,
    setLoading,
    isCalculating,
    shippingService,
    shippingCost,
    requireResearchAck,
    ackResearch,
    ackTerms,
    researchStatus,
    onSuccess
}: StripeFormInnerProps) => {
    const stripe = useStripe();
    const elements = useElements();

    const isAckIncomplete = Boolean(requireResearchAck && (!ackResearch || !ackTerms || !researchStatus));

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!stripe || !elements) return;

        if (requireResearchAck) {
            if (!researchStatus) {
                toast.error("Please select your research status or affiliation.");
                return;
            }
            if (!ackResearch || !ackTerms) {
                toast.error("Please acknowledge the Research Use Only and Terms conditions.");
                return;
            }
        }

        if (!shippingService || shippingCost === undefined) {
            toast.error("Please select a shipping method before proceeding.");
            return;
        }

        setLoading(true);

        try {
            const { error, paymentIntent } = await stripe.confirmPayment({
                elements,
                redirect: "if_required",
            });

            if (error) {
                toast.error(error.message || "Payment confirmation failed");
                setLoading(false);
            } else if (paymentIntent && (paymentIntent.status === "succeeded" || paymentIntent.status === "processing")) {
                await onSuccess(paymentIntent.id);
            } else {
                toast.error("Payment was not completed. Please check your card details.");
                setLoading(false);
            }
        } catch (err: any) {
            toast.error(err.message || "An unexpected error occurred");
            setLoading(false);
        }
    };

    const isButtonDisabled = isCalculating || !shippingService || shippingCost === undefined || isAckIncomplete || loading;

    return (
        <form onSubmit={handleSubmit} className="space-y-4">
            <div className="p-3 border rounded-md bg-background">
                <PaymentElement />
            </div>
            <Button
                type="submit"
                disabled={isButtonDisabled}
                className="w-full py-6 text-base font-bold transition-all shadow-md"
            >
                {loading ? (
                    <>
                        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                        Processing Secure Payment...
                    </>
                ) : isCalculating ? (
                    "Calculating Shipping..."
                ) : !shippingService || shippingCost === undefined ? (
                    "Select Shipping Method"
                ) : isAckIncomplete ? (
                    !researchStatus ? "Select research affiliation" : "Acknowledge terms to pay"
                ) : (
                    `Pay $${amount.toFixed(2)} with Card`
                )}
            </Button>
        </form>
    );
};


// -------------------------------------------------------------
// Main Universal Checkout Component
// -------------------------------------------------------------
const UniversalCheckout = ({
    amount,
    shippingCost,
    shippingService,
    shippingServiceCode,
    shippingCarrier,
    estimatedDays,
    tax,
    onAddressChange,
    externalAddress,
    isCalculating,
    hideAddress,
    hideShipping,
    hidePayment,
    appliedDiscounts,
    freeGiftItems
}: UniversalCheckoutProps) => {
    const { items, clearCart, markCartConverted } = useCart();
    const navigate = useNavigate();
    const [loading, setLoading] = useState(false);
    const [saveAddress, setSaveAddress] = useState(true);
    const [user, setUser] = useState<any>(null);
    const [profile, setProfile] = useState<any>(null);
    const [requireResearchAck, setRequireResearchAck] = useState(false);
    const [researchStatus, setResearchStatus] = useState<string>(() => {
        return sessionStorage.getItem("researcher_status") || "";
    });
    const [ackResearch, setAckResearch] = useState(false);
    const [ackTerms, setAckTerms] = useState(false);

    // Gating helpers for Kashu / Tagada compliance
    const isResearchAckIncomplete = Boolean(requireResearchAck && (!ackResearch || !ackTerms || !researchStatus));
    const ackDisabledReason = !researchStatus 
        ? "Select research status to proceed" 
        : "Acknowledge terms to pay";

    // Multi-Gateway Dynamic Settings State
    const [gatewaySettings, setGatewaySettings] = useState<PaymentGatewaysSettings>(DEFAULT_PAYMENT_SETTINGS);
    const [activeProvider, setActiveProvider] = useState<PaymentGatewayProvider>(DEFAULT_PAYMENT_SETTINGS.activeProvider);
    const [stripeClientSecret, setStripeClientSecret] = useState<string | null>(null);
    const [manualReference, setManualReference] = useState("");
    const [draftOrderMemo] = useState(() => `#ORD-${Math.random().toString(36).substring(2, 7).toUpperCase()}`);
    const paypalContainerRef = useRef<HTMLDivElement>(null);

    const [paypalSdkLoaded, setPaypalSdkLoaded] = useState(false);

    // Generic Card Form State (Authorize.Net, Clover, NMI)
    const [cardData, setCardData] = useState({
        number: "",
        expMonth: "",
        expYear: "",
        cvv: "",
        cardholderName: ""
    });

    // Custom Address Collection State
    const [addressState, setAddressState] = useState({
        full_name: "",
        email: "",
        line1: "",
        line2: "",
        city: "",
        state: "",
        postal_code: "",
        country: "US"
    });

    // Inline Auth State (When Account is Required)
    const [requireLoginForCheckout, setRequireLoginForCheckout] = useState(true);
    const [authTab, setAuthTab] = useState<"signin" | "register">("signin");
    const [authEmail, setAuthEmail] = useState("");
    const [authPassword, setAuthPassword] = useState("");
    const [authFullName, setAuthFullName] = useState("");
    const [authPhone, setAuthPhone] = useState("");
    const [showAuthPassword, setShowAuthPassword] = useState(false);
    const [authSubmitting, setAuthSubmitting] = useState(false);
    const [selectedP2PMethod, setSelectedP2PMethod] = useState<"zelle" | "venmo" | "cashapp">("zelle");


    // 1. Fetch site settings & payment gateway configuration
    useEffect(() => {
        const fetchSettings = async () => {
            try {
                const { data } = await supabase
                    .from("app_settings" as any)
                    .select("key, value")
                    .in("key", [
                        "require_research_acknowledgment",
                        "require_login_for_checkout",
                        "payment_active_provider",
                        "payment_backup_provider",
                        "payment_auto_failover",
                        "payment_fail_threshold",
                        "payment_square_config",
                        "payment_stripe_config",
                        "payment_authorizenet_config",
                        "payment_clover_config",
                        "payment_nmi_config",
                        "payment_paypal_config",
                        "payment_tagadapay_config",
                        "payment_veyra_config",
                        "payment_thix_config",
                        "payment_manual_config",
                        "payment_p2p_config"
                    ]);

                if (data && data.length > 0) {
                    const ack = data.find(s => s.key === "require_research_acknowledgment");
                    const reqLogin = data.find(s => s.key === "require_login_for_checkout");
                    const activeP = data.find(s => s.key === "payment_active_provider");
                    const backupP = data.find(s => s.key === "payment_backup_provider");
                    const autoFail = data.find(s => s.key === "payment_auto_failover");
                    const failThresh = data.find(s => s.key === "payment_fail_threshold");
                    const squareCfg = data.find(s => s.key === "payment_square_config");
                    const stripeCfg = data.find(s => s.key === "payment_stripe_config");
                    const authNetCfg = data.find(s => s.key === "payment_authorizenet_config");
                    const cloverCfg = data.find(s => s.key === "payment_clover_config");
                    const nmiCfg = data.find(s => s.key === "payment_nmi_config");
                    const paypalCfg = data.find(s => s.key === "payment_paypal_config");
                    const tagadaCfg = data.find(s => s.key === "payment_tagadapay_config");
                    const veyraCfg = data.find(s => s.key === "payment_veyra_config");
                    const thixCfg = data.find(s => s.key === "payment_thix_config");
                    const manualCfg = data.find(s => s.key === "payment_manual_config");
                    const p2pCfg = data.find(s => s.key === "payment_p2p_config");

                    if (ack) setRequireResearchAck(ack.value === "true");
                    if (reqLogin) setRequireLoginForCheckout(reqLogin.value === "true");
                    
                    let newProvider = (activeP?.value as PaymentGatewayProvider) || DEFAULT_PAYMENT_SETTINGS.activeProvider;
                    
                    // Admin preview override (allows safe testing via ?preview_gateway=thix without affecting live customers)
                    const searchParams = new URLSearchParams(window.location.search);
                    const previewGateway = searchParams.get("preview_gateway");
                    if (previewGateway) {
                        console.log("[Checkout] Preview Gateway override activated:", previewGateway);
                    }
                    if (previewGateway === "veyra" || previewGateway === "tagadapay" || previewGateway === "thix" || previewGateway === "relay") {
                        newProvider = previewGateway as PaymentGatewayProvider;
                    }
                    setActiveProvider(newProvider);

                    const parsedManual = manualCfg?.value ? JSON.parse(manualCfg.value) : {};
                    const parsedP2P = p2pCfg?.value ? JSON.parse(p2pCfg.value) : {};
                    const parsedTagada = tagadaCfg?.value ? JSON.parse(tagadaCfg.value) : {};
                    const parsedVeyra = veyraCfg?.value ? JSON.parse(veyraCfg.value) : {};
                    const parsedThix = thixCfg?.value ? JSON.parse(thixCfg.value) : {};

                    const zelleIsOn = typeof parsedManual.zelleEnabled === "boolean" ? parsedManual.zelleEnabled : (typeof parsedP2P.zelle?.enabled === "boolean" ? parsedP2P.zelle.enabled : true);
                    const venmoIsOn = typeof parsedManual.venmoEnabled === "boolean" ? parsedManual.venmoEnabled : (typeof parsedP2P.venmo?.enabled === "boolean" ? parsedP2P.venmo.enabled : true);
                    const cashAppIsOn = typeof parsedManual.cashAppEnabled === "boolean" ? parsedManual.cashAppEnabled : (typeof parsedP2P.cashapp?.enabled === "boolean" ? parsedP2P.cashapp.enabled : true);

                    setGatewaySettings(prev => ({
                        ...prev,
                        activeProvider: newProvider,
                        backupProvider: (backupP?.value as PaymentGatewayProvider) || prev.backupProvider,
                        autoFailoverEnabled: autoFail ? autoFail.value === "true" : prev.autoFailoverEnabled,
                        failThreshold: failThresh ? Number(failThresh.value) : prev.failThreshold,
                        square: squareCfg?.value ? { ...prev.square, ...JSON.parse(squareCfg.value) } : prev.square,
                        stripe: stripeCfg?.value ? { ...prev.stripe, ...JSON.parse(stripeCfg.value) } : prev.stripe,
                        tagadapay: { ...prev.tagadapay, ...parsedTagada, apiKey: "" },
                        veyra: { ...prev.veyra, ...parsedVeyra, secretKey: "", webhookSecret: "" },
                        thix: { ...prev.thix, ...parsedThix, clientSecret: "" },
                        authorizenet: authNetCfg?.value ? { ...prev.authorizenet, ...JSON.parse(authNetCfg.value), transactionKey: "" } : prev.authorizenet,
                        clover: cloverCfg?.value ? { ...prev.clover, ...JSON.parse(cloverCfg.value), apiToken: "" } : prev.clover,
                        nmi: nmiCfg?.value ? { ...prev.nmi, ...JSON.parse(nmiCfg.value), securityKey: "" } : prev.nmi,
                        paypal: paypalCfg?.value ? { ...prev.paypal, ...JSON.parse(paypalCfg.value) } : prev.paypal,
                        manual: { ...prev.manual, ...parsedManual },
                        p2p: {
                            ...prev.p2p,
                            ...parsedP2P,
                            enabled: zelleIsOn || venmoIsOn || cashAppIsOn,
                            zelle: {
                                ...prev.p2p.zelle,
                                ...(parsedP2P.zelle || {}),
                                enabled: zelleIsOn,
                                handle: parsedManual.zelleEmail || parsedP2P.zelle?.handle || prev.p2p.zelle.handle,
                                recipientName: parsedManual.zelleName || parsedP2P.zelle?.recipientName || prev.p2p.zelle.recipientName,
                                qrCodeUrl: parsedManual.zelleQrUrl || parsedP2P.zelle?.qrCodeUrl || prev.p2p.zelle.qrCodeUrl,
                                instructions: parsedManual.instructions || parsedP2P.zelle?.instructions || prev.p2p.zelle.instructions
                            },
                            venmo: {
                                ...prev.p2p.venmo,
                                ...(parsedP2P.venmo || {}),
                                enabled: venmoIsOn,
                                handle: parsedManual.venmoUser || parsedP2P.venmo?.handle || prev.p2p.venmo.handle,
                                qrCodeUrl: parsedManual.venmoQrUrl || parsedP2P.venmo?.qrCodeUrl || prev.p2p.venmo.qrCodeUrl,
                                instructions: parsedManual.instructions || parsedP2P.venmo?.instructions || prev.p2p.venmo.instructions
                            },
                            cashapp: {
                                ...prev.p2p.cashapp,
                                ...(parsedP2P.cashapp || {}),
                                enabled: cashAppIsOn,
                                handle: parsedManual.cashAppTag || parsedP2P.cashapp?.handle || prev.p2p.cashapp.handle,
                                qrCodeUrl: parsedManual.cashAppQrUrl || parsedP2P.cashapp?.qrCodeUrl || prev.p2p.cashapp.qrCodeUrl,
                                instructions: parsedManual.instructions || parsedP2P.cashapp?.instructions || prev.p2p.cashapp.instructions
                            }
                        }
                    }));

                }

            } catch (err) {
                // Silently fallback to default settings
            }
        };
        fetchSettings();
    }, []);

    // Sync externalAddress if provided
    useEffect(() => {
        if (externalAddress) {
            setAddressState(prev => ({
                ...prev,
                ...externalAddress
            }));
        }
    }, [externalAddress]);

    // Fetch user & profile for address autofill
    useEffect(() => {
        let isMounted = true;
        const fetchUserAndProfile = async () => {
            const { data: { user } } = await supabase.auth.getUser();
            if (!isMounted) return;
            setUser(user);

            if (user) {
                const { data: profile } = await supabase
                    .from('profiles')
                    .select('*')
                    .eq('user_id', user.id)
                    .maybeSingle();

                let lastOrderAddress: any = null;
                // If profile doesn't have shipping address, check the user's most recent order
                if (!profile?.shipping_address_line1 && !profile?.address_line1) {
                    const { data: lastOrder } = await supabase
                        .from('orders')
                        .select('customer_name, shipping_address_line1, shipping_address_line2, shipping_city, shipping_state, shipping_postal_code, shipping_country')
                        .eq('user_id', user.id)
                        .order('created_at', { ascending: false })
                        .limit(1)
                        .maybeSingle();
                    if (lastOrder) lastOrderAddress = lastOrder;
                }

                if (isMounted) {
                    if (profile) setProfile(profile);

                    const savedFullName = profile?.full_name || lastOrderAddress?.customer_name || user.user_metadata?.full_name || "";
                    const savedLine1 = profile?.shipping_address_line1 || profile?.address_line1 || lastOrderAddress?.shipping_address_line1 || "";
                    const savedLine2 = profile?.shipping_address_line2 || profile?.address_line2 || lastOrderAddress?.shipping_address_line2 || "";
                    const savedCity = profile?.shipping_city || profile?.city || lastOrderAddress?.shipping_city || "";
                    const savedState = profile?.shipping_state || profile?.state || lastOrderAddress?.shipping_state || "";
                    const savedZip = profile?.shipping_postal_code || profile?.postal_code || lastOrderAddress?.shipping_postal_code || "";

                    const savedAddress = {
                        full_name: savedFullName,
                        email: user.email || "",
                        line1: savedLine1,
                        line2: savedLine2,
                        city: savedCity,
                        state: savedState,
                        postal_code: savedZip,
                        country: "US"
                    };

                    setAddressState(savedAddress);
                    if (onAddressChange && (savedLine1 || savedFullName)) {
                        onAddressChange(savedAddress);
                    }
                }
            }
        };
        fetchUserAndProfile();
        return () => { isMounted = false; };
    }, []);

    const handleInlineSignIn = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!authEmail || !authPassword) {
            toast.error("Please enter your email and password.");
            return;
        }
        setAuthSubmitting(true);
        try {
            const { data, error } = await supabase.auth.signInWithPassword({
                email: authEmail.trim(),
                password: authPassword,
            });
            if (error) throw error;
            if (data.user) {
                setUser(data.user);
                toast.success("Signed in successfully!");

                const { data: profile } = await supabase
                    .from('profiles')
                    .select('*')
                    .eq('user_id', data.user.id)
                    .maybeSingle();

                let lastOrderAddress: any = null;
                if (!profile?.shipping_address_line1 && !profile?.address_line1) {
                    const { data: lastOrder } = await supabase
                        .from('orders')
                        .select('customer_name, shipping_address_line1, shipping_address_line2, shipping_city, shipping_state, shipping_postal_code, shipping_country')
                        .eq('user_id', data.user.id)
                        .order('created_at', { ascending: false })
                        .limit(1)
                        .maybeSingle();
                    if (lastOrder) lastOrderAddress = lastOrder;
                }

                if (profile) setProfile(profile);

                const savedFullName = profile?.full_name || lastOrderAddress?.customer_name || data.user.user_metadata?.full_name || "";
                const savedLine1 = profile?.shipping_address_line1 || profile?.address_line1 || lastOrderAddress?.shipping_address_line1 || "";
                const savedLine2 = profile?.shipping_address_line2 || profile?.address_line2 || lastOrderAddress?.shipping_address_line2 || "";
                const savedCity = profile?.shipping_city || profile?.city || lastOrderAddress?.shipping_city || "";
                const savedState = profile?.shipping_state || profile?.state || lastOrderAddress?.shipping_state || "";
                const savedZip = profile?.shipping_postal_code || profile?.postal_code || lastOrderAddress?.shipping_postal_code || "";

                const savedAddress = {
                    full_name: savedFullName,
                    email: data.user.email || "",
                    line1: savedLine1,
                    line2: savedLine2,
                    city: savedCity,
                    state: savedState,
                    postal_code: savedZip,
                    country: "US"
                };

                setAddressState(savedAddress);
                if (onAddressChange) onAddressChange(savedAddress);
            }
        } catch (err: any) {
            toast.error(err.message || "Invalid email or password.");
        } finally {
            setAuthSubmitting(false);
        }
    };

    const isValidPhone = (phoneStr: string) => {
        const phoneRegex = /^\(\d{3}\)\s\d{3}-\d{4}$/;
        return phoneRegex.test(phoneStr);
    };

    const handleInlineRegister = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!authEmail || !authPassword || !authFullName || !authPhone) {
            toast.error("Please fill in all required fields.");
            return;
        }

        if (!isValidPhone(authPhone)) {
            toast.error("Please enter a valid phone number (example: (305) 555-1234)");
            return;
        }

        setAuthSubmitting(true);
        try {
            const { data, error: funcError } = await supabase.functions.invoke('register-user', {
                body: {
                    email: authEmail.trim(),
                    password: authPassword,
                    fullName: authFullName.trim(),
                    phone: authPhone.trim(),
                    autoConfirm: true,
                    redirectTo: `${window.location.origin}/checkout`
                }
            });

            if (funcError || data?.error) {
                let errorMessage = data?.error;
                if (funcError) {
                    try {
                        const errorBody = await funcError.context?.clone().json();
                        if (errorBody?.error) {
                            errorMessage = errorBody.error;
                        } else if (errorBody?.message) {
                            errorMessage = errorBody.message;
                        }
                    } catch (_) {}
                    if (!errorMessage) {
                        errorMessage = funcError.message;
                    }
                }

                if (
                    errorMessage?.includes("already registered") ||
                    errorMessage?.includes("email_exists") ||
                    errorMessage?.includes("User already exists")
                ) {
                    toast.info("This email is already registered. Please enter your password to sign in.");
                    setAuthTab("signin");
                    return;
                }

                throw new Error(errorMessage || "Registration failed");
            }

            // Auto sign in immediately
            const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
                email: authEmail.trim(),
                password: authPassword,
            });

            if (signInError) {
                toast.success("Account created! Please sign in with your password to continue.");
                setAuthTab("signin");
            } else if (signInData.user) {
                setUser(signInData.user);
                toast.success("Account created & signed in!");
                setAddressState(prev => {
                    const next = {
                        ...prev,
                        full_name: authFullName.trim(),
                        email: authEmail.trim(),
                    };
                    if (onAddressChange) onAddressChange(next);
                    return next;
                });
            }
        } catch (err: any) {
            toast.error(err.message || "Failed to create account.");
        } finally {
            setAuthSubmitting(false);
        }
    };

    const handleSignOut = async () => {
        await supabase.auth.signOut();
        setUser(null);
        setProfile(null);
        toast.info("Signed out. Please sign in or create an account to proceed.");
    };

    // Dynamically load Accept.js if Authorize.Net is active
    useEffect(() => {
        if (activeProvider === "authorizenet" && gatewaySettings.authorizenet.clientKey && gatewaySettings.authorizenet.clientKey.length > 20) {
            const scriptId = "authorizenet-accept-js";
            if (!document.getElementById(scriptId)) {
                const script = document.createElement("script");
                script.id = scriptId;
                script.src = gatewaySettings.authorizenet.environment === "production"
                    ? "https://js.authorize.net/v1/Accept.js"
                    : "https://jstest.authorize.net/v1/Accept.js";
                script.async = true;
                document.body.appendChild(script);
            }
        }
    }, [activeProvider, gatewaySettings.authorizenet.environment]);

    // Dynamically load PayPal SDK if PayPal is active
    useEffect(() => {
        const paypalClientId = gatewaySettings.paypal.clientId || import.meta.env.VITE_PAYPAL_CLIENT_ID;
        if (activeProvider === "paypal" && paypalClientId && !paypalClientId.includes("your-paypal-client-id")) {
            const scriptId = "paypal-sdk-script";
            let script = document.getElementById(scriptId) as HTMLScriptElement;
            if (!script) {
                script = document.createElement("script");
                script.id = scriptId;
                script.src = `https://www.paypal.com/sdk/js?client-id=${paypalClientId}&currency=USD&intent=capture`;
                script.async = true;
                script.onload = () => setPaypalSdkLoaded(true);
                document.body.appendChild(script);
            } else {
                setPaypalSdkLoaded(true);
            }
        }
    }, [activeProvider, gatewaySettings.paypal.clientId]);

    // Render PayPal Buttons when loaded
    useEffect(() => {
        if (activeProvider === "paypal" && paypalSdkLoaded && paypalContainerRef.current && (window as any).paypal) {
            paypalContainerRef.current.innerHTML = "";
            try {
                (window as any).paypal.Buttons({
                    style: {
                        layout: 'vertical',
                        color: 'gold',
                        shape: 'rect',
                        label: 'paypal'
                    },
                    createOrder: (data: any, actions: any) => {
                        return actions.order.create({
                            purchase_units: [{
                                amount: {
                                    value: amount.toFixed(2)
                                }
                            }]
                        });
                    },
                    onApprove: async (data: any, actions: any) => {
                        const details = await actions.order.capture();
                        await handleProcessPayment(undefined, undefined, undefined, details.id);
                    },
                    onError: (err: any) => {
                        toast.error("PayPal checkout error. Please try again.");
                    }
                }).render(paypalContainerRef.current);
            } catch (e) {
                // Ignore render error
            }
        }
    }, [activeProvider, paypalSdkLoaded, amount]);

    // Initialize Stripe Client
    const stripePromise = useMemo(() => {
        const pk = gatewaySettings.stripe.publishableKey || import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;
        if (activeProvider === "stripe" && pk && pk.startsWith("pk_") && !pk.includes("your_publishable_key")) {
            return loadStripe(pk);
        }
        return null;
    }, [activeProvider, gatewaySettings.stripe.publishableKey]);

    useEffect(() => {
        if (activeProvider === "stripe" && amount > 0 && shippingService) {
            const initStripeIntent = async () => {
                try {
                    const response = await fetch(`${supabase.supabaseUrl}/functions/v1/create-payment-intent`, {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "Authorization": `Bearer ${supabase.supabaseKey}`,
                            "apikey": supabase.supabaseKey,
                        },
                        body: JSON.stringify({
                            amount: amount,
                            currency: "usd",
                        }),
                    });
                    const data = await response.json();
                    if (data?.clientSecret) {
                        setStripeClientSecret(data.clientSecret);
                    }
                } catch (e) {
                    // Ignore Stripe intent creation error
                }
            };
            initStripeIntent();
        }
    }, [activeProvider, amount, shippingService]);

    const handleAddressInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value } = e.target;
        const updated = { ...addressState, [name]: value };
        setAddressState(updated);
        if (onAddressChange) onAddressChange(updated);
    };

    const handleStreetManualChange = (val: string) => {
        const updated = { ...addressState, line1: val };
        setAddressState(updated);
        if (onAddressChange) onAddressChange(updated);
    };

    // Helper: Create draft order in Supabase
    const createDraftOrder = async (): Promise<string> => {
        if (!items || items.length === 0) {
            throw new Error("Your cart is empty. Please add products before placing an order.");
        }

        const effectiveEmail = (user ? user.email : addressState.email || "").trim();
        if (!effectiveEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(effectiveEmail)) {
            throw new Error("Please enter a valid email address before proceeding.");
        }

        if (!addressState.full_name?.trim() || !addressState.line1?.trim() || !addressState.city?.trim() || !addressState.postal_code?.trim()) {
            throw new Error("Please complete your full name and shipping address before proceeding.");
        }

        let orderUserId = user?.id || null;

        if (user && saveAddress) {
            try {
                await supabase
                    .from('profiles')
                    .update({
                        full_name: addressState.full_name || undefined,
                        address_line1: addressState.line1,
                        address_line2: addressState.line2,
                        city: addressState.city,
                        state: addressState.state,
                        postal_code: addressState.postal_code,
                        country: addressState.country
                    })
                    .eq('user_id', user.id);
            } catch (e) {
                // Non-critical profile update error
            }
        }


        const orderData = {
            user_id: orderUserId,
            customer_email: user ? user.email : addressState.email,
            status: "pending_payment",
            total_amount: amount,
            tax: tax,
            tax_amount: tax,
            shipping_cost: shippingCost,

            shipping_service: shippingService,
            shipping_service_code: shippingServiceCode || null,
            shipping_carrier: shippingCarrier || null,
            estimated_delivery_days: estimatedDays ? String(estimatedDays) : null,
            customer_name: addressState.full_name,

            shipping_address_line1: addressState.line1,
            shipping_address_line2: addressState.line2,
            shipping_city: addressState.city,
            shipping_state: addressState.state,
            shipping_postal_code: addressState.postal_code,
            shipping_country: addressState.country,
            shipping_address: {
                full_name: addressState.full_name,
                email: addressState.email,
                line1: addressState.line1,
                line2: addressState.line2,
                city: addressState.city,
                state: addressState.state,
                postal_code: addressState.postal_code,
                country: addressState.country,
                phone: addressState.phone || null,
                research_status: researchStatus || null,
                ruo_acknowledged: Boolean(ackResearch)
            },
            payment_method: (activeProvider === "authorizenet" || activeProvider === "relay" || activeProvider === "thix") ? "credit_card" : activeProvider,
            payment_gateway: (activeProvider === "authorizenet" || activeProvider === "relay" || activeProvider === "thix") ? "credit_card" : activeProvider,
            payment_provider: activeProvider,
        };



        const { data: order, error: orderError } = await supabase
            .from("orders")
            .insert(orderData)
            .select()
            .single();

        if (orderError) throw orderError;

        // Insert Order Items
        const orderItems: any[] = items.map((item) => {
            const isBulk = item.is_bulk || item.variant.bulk_only;
            const singleVialPrice = item.variant.price / (item.variant.pack_size || 1);
            let itemPrice = isBulk ? (item.variant.bulk_price || singleVialPrice) : item.variant.price;
            if (isBulk && item.with_labels) {
                itemPrice += (item.variant.bulk_label_fee !== undefined ? item.variant.bulk_label_fee : 0.15);
            }
            return {
                order_id: order.id,
                variant_id: item.variant.id,
                product_id: item.variant.product_id,
                quantity: item.quantity,
                unit_price: itemPrice,
                price_at_time: itemPrice,
                custom_label_url: item.custom_label_url || null,
                custom_label_image_url: item.custom_label_url || null,
                custom_label_instructions: item.custom_label_instructions || null,
            };
        });

        if (freeGiftItems && freeGiftItems.length > 0) {
            for (const gift of freeGiftItems) {
                let variantId = gift.variantId;
                if (!variantId && gift.productId) {
                    try {
                        const { data: vData } = await supabase
                            .from("product_variants")
                            .select("id")
                            .eq("product_id", gift.productId)
                            .order("stock_quantity", { ascending: false })
                            .limit(1)
                            .maybeSingle();
                        if (vData?.id) {
                            variantId = vData.id;
                        }
                    } catch (e) {
                        console.error("Failed to fallback query gift variantId:", e);
                    }
                }
                if (variantId && gift.productId) {
                    orderItems.push({
                        order_id: order.id,
                        variant_id: variantId,
                        product_id: gift.productId,
                        quantity: gift.quantity || 1,
                        unit_price: 0,
                        price_at_time: 0,
                        custom_label_url: null,
                        custom_label_image_url: null,
                        custom_label_instructions: "Free Promotional Perk",
                    });
                }
            }
        }

        const { error: itemsError } = await supabase
            .from("order_items")
            .insert(orderItems);

        if (itemsError) throw itemsError;

        return order.id;
    };

    // -------------------------------------------------------------
    // Generic Universal Payment Execution
    // -------------------------------------------------------------
    const handleProcessPayment = async (
        sourceId?: string, 
        paymentIntentId?: string, 
        opaqueData?: any, 
        paypalOrderId?: string,
        additionalData?: { sessionId?: string; basis_theory_token_intent_id?: string; cardSummary?: any; walletType?: string; intentId?: string; orderId?: string }
    ) => {
        if (requireResearchAck) {
            if (!researchStatus) {
                toast.error("Please select your research status or affiliation.");
                return;
            }
            if (!ackResearch || !ackTerms) {
                toast.error("Please acknowledge that products are for research use only and agree to terms.");
                return;
            }
        }

        setLoading(true);

        try {
            const orderId = additionalData?.orderId || await createDraftOrder();

            const baseUrl = (supabase as any).supabaseUrl || import.meta.env.VITE_SUPABASE_URL;
            const apiKey = (supabase as any).supabaseKey || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

            // Case Relay Gateway (Stealth Server-to-Server Endpoint)
            if (activeProvider === "relay") {
                const endpoint = "/api/relay-charge";

                console.log("[Checkout] Processing secure card authorization...");

                const relayRes = await fetch(endpoint, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        orderId,
                        amount: Math.round(amount * 100),
                        currency: "usd",
                        customer: {
                            name: cardData.cardholderName || addressState.full_name,
                            email: user ? user.email : addressState.email,
                            phone: addressState.phone,
                            billingAddress: {
                                line1: addressState.line1,
                                city: addressState.city,
                                state: addressState.state,
                                postalCode: cardData.billingZip || addressState.postal_code,
                                country: addressState.country || "US"
                            }
                        },
                        cardDetails: {
                            number: String(cardData.number).replace(/\s|-/g, ""),
                            expMonth: cardData.expMonth,
                            expYear: cardData.expYear,
                            cvv: cardData.cvv,
                            cardholderName: cardData.cardholderName || addressState.full_name,
                            billingZip: cardData.billingZip || addressState.postal_code,
                        },
                        metadata: {
                            orderType: "standard",
                            itemsCount: items.length
                        }
                    })
                });

                const relayResult = await relayRes.json();
                console.log("[Relay Checkout] Upstream relay response:", relayResult);

                if (!relayRes.ok || !relayResult.success) {
                    const errMsg = relayResult.message || relayResult.error || "Payment relay processing failed";
                    throw new Error(errMsg);
                }

                // Finalize order status, coupons, affiliate commission, and system email notifications
                try {
                    const appliedCouponCodes = appliedDiscounts?.map(d => d.code) || [];
                    const finalizeRes = await fetch(`${baseUrl}/functions/v1/process-universal-payment`, {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "Authorization": `Bearer ${apiKey}`,
                            "apikey": apiKey,
                        },
                        body: JSON.stringify({
                            provider: "relay",
                            paymentIntentId: relayResult.paymentIntentId || relayResult.transactionId,
                            amount,
                            currency: "USD",
                            orderId,
                            customerEmail: user ? user.email : addressState.email,
                            applied_coupons: appliedCouponCodes,
                            discounts: appliedDiscounts || [],
                        }),
                    });

                    // Fallback in case the Edge Function has not been redeployed with provider === "relay" yet
                    if (!finalizeRes.ok) {
                        let productDiscount = 0;
                        let shippingDiscount = 0;
                        if (appliedDiscounts && Array.isArray(appliedDiscounts)) {
                            appliedDiscounts.forEach((d: any) => {
                                if (d.target === "shipping") shippingDiscount += Number(d.amount || 0);
                                else productDiscount += Number(d.amount || 0);
                            });
                        }

                        await supabase
                            .from("orders")
                            .update({
                                status: "processing",
                                payment_method: "credit_card",
                                payment_gateway: "credit_card",
                                payment_provider: "relay",
                                payment_status: "paid",
                                payment_intent_id: relayResult.paymentIntentId || null,
                                applied_coupons: appliedCouponCodes,
                                product_discount: productDiscount,
                                shipping_discount: shippingDiscount,
                            } as any)
                            .eq("id", orderId);

                        for (const code of appliedCouponCodes) {
                            const trimmedCode = String(code || "").trim().toUpperCase();
                            if (!trimmedCode) continue;
                            await (supabase as any).rpc("increment_coupon_usage", { coupon_code: trimmedCode });
                        }

                        try {
                            await (supabase as any).rpc("process_order_affiliate_commission", { p_order_id: orderId });
                        } catch {}

                        await Promise.allSettled([
                            supabase.functions.invoke("send-system-notification", {
                                body: {
                                    type: "order_confirmation",
                                    data: { order_id: orderId },
                                    related_id: orderId,
                                },
                            }),
                            supabase.functions.invoke("send-system-notification", {
                                body: {
                                    type: "admin_order_notification",
                                    data: { order_id: orderId },
                                    related_id: orderId,
                                },
                            }),
                        ]);
                    }
                } catch (finalizeErr) {
                    console.warn("[Checkout] Post-payment order finalization warning:", finalizeErr);
                }

                try {
                    markCartConverted(orderId).catch(() => {});
                    trackFunnelStep("order_completed", {
                        orderId,
                        amount,
                        provider: "relay",
                    }).catch(() => {});
                } catch {}

                clearCart();

                // Save verification proof in sessionStorage for Order Confirmation verification card
                try {
                    sessionStorage.setItem("relay_verification_" + orderId, JSON.stringify(relayResult));
                } catch {}

                toast.success("Payment approved successfully!");
                navigate("/order-confirmation/" + orderId);
                return relayResult;
            }

            const response = await fetch(`${baseUrl}/functions/v1/process-universal-payment`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${apiKey}`,
                    "apikey": apiKey,
                },
                body: JSON.stringify({
                    provider: activeProvider,
                    sourceId,
                    sessionId: additionalData?.sessionId,
                    tokenIntentId: additionalData?.basis_theory_token_intent_id || sourceId,
                    cardSummary: additionalData?.cardSummary || {},
                    walletType: additionalData?.walletType || (additionalData?.cardSummary?.brand === "apple_pay" ? "apple_pay" : undefined),
                    channel: gatewaySettings.veyra.channel || "livwell_direct",
                    veyraSecretKey: undefined,
                    paymentIntentId,
                    paypalOrderId,
                    opaqueData,
                    amount,
                    currency: "USD",
                    orderId,
                    returnUrl: `${window.location.origin}/order-confirmation?orderId=${orderId}`,
                    customerEmail: user ? user.email : addressState.email,
                    locationId: gatewaySettings.square.locationId || import.meta.env.VITE_SQUARE_LOCATION_ID,
                    apiLoginId: gatewaySettings.authorizenet.apiLoginId,
                    authNetTransactionKey: undefined,
                    merchantId: gatewaySettings.clover.merchantId,
                    nmiSecurityKey: undefined,
                    storeId: gatewaySettings.tagadapay.storeId || import.meta.env.VITE_TAGADAPAY_STORE_ID,
                    paymentFlowId: gatewaySettings.tagadapay.paymentFlowId || import.meta.env.VITE_TAGADAPAY_PAYMENT_FLOW_ID,
                    tagadaApiKey: undefined,
                    cardDetails: (activeProvider === "nmi" || activeProvider === "clover" || activeProvider === "authorizenet" || activeProvider === "manual_terminal" || activeProvider === "offline_card") ? cardData : undefined,
                    isProduction: 
                        activeProvider === "square" ? gatewaySettings.square.environment === "production" :
                        activeProvider === "tagadapay" ? gatewaySettings.tagadapay.environment === "production" :
                        activeProvider === "veyra" ? gatewaySettings.veyra.environment === "production" :
                        activeProvider === "thix" ? gatewaySettings.thix.environment === "production" :
                        activeProvider === "authorizenet" ? (gatewaySettings.authorizenet.environment === "production" || gatewaySettings.authorizenet.apiLoginId === "9myM44hA4") :
                        activeProvider === "clover" ? gatewaySettings.clover.environment === "production" :
                        gatewaySettings.paypal.environment === "production",
                    items: items.map(item => ({
                        name: `${item.variant.product.name} (${item.variant.vial_type.name})`,
                        quantity: item.quantity,
                        price: item.variant.price,
                        basePriceMoney: {
                            amount: Math.round(item.variant.price * 100),
                            currency: "USD"
                        }
                    })),
                    shippingAddress: {
                        addressLine1: addressState.line1,
                        addressLine2: addressState.line2,
                        locality: addressState.city,
                        administrativeDistrictLevel1: addressState.state,
                        postalCode: addressState.postal_code,
                        country: addressState.country,
                        firstName: addressState.full_name.split(' ')[0] || '',
                        lastName: addressState.full_name.split(' ').slice(1).join(' ') || ''
                    },
                    shippingCost,
                    tax,
                    applied_coupons: appliedDiscounts?.map(d => d.code) || [],
                    discounts: appliedDiscounts || [],
                    manualReference
                }),
            });

            const result = await response.json();

            if (!response.ok) {
                if (result.isCriticalAccountError && gatewaySettings.autoFailoverEnabled && gatewaySettings.backupProvider !== activeProvider) {
                    toast.error("Card processing temporarily unavailable. Switching to secure backup processor...", { id: "payment-error" });
                    setActiveProvider(gatewaySettings.backupProvider);
                    setLoading(false);
                    return result;
                }
                const errText = typeof result.error === "string" && result.error !== "[object Object]"
                    ? result.error
                    : result.error?.message || (typeof result.message === "string" ? result.message : "Payment failed");
                throw new Error(errText);
            }

            if (result.requireAction === "threeds_auth" || result.requireAction === "redirect") {
                return { ...result, orderId };
            }

            try {
                markCartConverted(orderId).catch(() => {});
                trackFunnelStep("order_completed", {
                    orderId,
                    amount,
                    provider: activeProvider,
                }).catch(() => {});
            } catch {}

            clearCart();
            toast.success("Order placed successfully!");
            navigate(`/order-confirmation/${orderId}`);
            return result;

        } catch (error: any) {
            let msg = "Failed to process payment";
            if (typeof error === "string") msg = error;
            else if (error?.message && typeof error.message === "string" && error.message !== "[object Object]") msg = error.message;
            else if (error?.error && typeof error.error === "string") msg = error.error;
            else if (error?.error?.message) msg = error.error.message;

            msg = msg.replace(/authorize\.net/gi, "card processor").replace(/authorizenet/gi, "card processor");
            const lower = msg.toLowerCase();
            if ((lower.includes("live") && lower.includes("cannot accept test card")) || lower.includes("live_mode") || lower.includes("known test card")) {
                msg = "Your card was declined: The gateway is in live mode and cannot accept test card numbers.";
            } else if (lower.includes("one or more validation errors") || lower.includes("validation error") || lower.includes("invalid card") || lower.includes("expiration") || lower.includes("cvv") || lower.includes("security code")) {
                msg = "Please check your card details. The card number, expiration date, or CVV is invalid.";
            } else if (lower.includes("insufficient funds") || lower.includes("balance")) {
                msg = "Payment declined due to insufficient funds. Please use an alternate card.";
            } else if (lower.includes("declined") || lower.includes("do not honor") || lower.includes("card_declined")) {
                msg = "Your card was declined by the issuer. Please try another card or contact your bank.";
            } else if (lower.includes("already completed") || lower.includes("not been charged again")) {
                msg = "This payment attempt has expired. Please re-enter your card details to complete your order.";
            } else if (lower.includes("session") || lower.includes("token") || lower.includes("basis_theory") || lower.includes("unverifiable") || lower.includes("gateway") || lower.includes("failed to process") || lower.includes("500") || lower.includes("400") || lower.includes("failed to initialize")) {
                msg = "Unable to process payment with this card. Please verify your card details or try another payment method.";
            }

            trackFunnelStep("payment_failed", {
                error: msg,
                provider: activeProvider,
                amount,
            });
            toast.error(msg, { id: "payment-error" });
            return { error: msg, ok: false };
        } finally {
            setLoading(false);
        }
    };

    // Authorize.Net Accept.js Card Tokenization Handler
    const handleAuthorizeNetSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (requireResearchAck) {
            if (!researchStatus) {
                toast.error("Please select your research status or affiliation.", { id: "checkout-ack" });
                return;
            }
            if (!ackResearch || !ackTerms) {
                toast.error("Please acknowledge terms and research use conditions before proceeding.", { id: "checkout-ack" });
                return;
            }
        }

        if (!shippingService || shippingCost === undefined) {
            toast.error("Please select a shipping method before paying.", { id: "checkout-shipping" });
            return;
        }

        if (!gatewaySettings.authorizenet.apiLoginId || !gatewaySettings.authorizenet.clientKey) {
            toast.error("Payment method currently unavailable. Please select an alternate payment method.", { id: "payment-error" });
            return;
        }

        const accept = (window as any).Accept;
        if (!accept) {
            toast.error("Secure payment fields are loading. Please try again in a few seconds.", { id: "payment-error" });
            return;
        }

        setLoading(true);

        const authData = {
            clientKey: gatewaySettings.authorizenet.clientKey,
            apiLoginID: gatewaySettings.authorizenet.apiLoginId,
        };

        const cardPayload = {
            cardNumber: cardData.number.replace(/\s+/g, ''),
            month: cardData.expMonth.padStart(2, '0'),
            year: cardData.expYear.length === 2 ? `20${cardData.expYear}` : cardData.expYear,
            cardCode: cardData.cvv,
        };

        accept.dispatchData({ authData, cardData: cardPayload }, (response: any) => {
            if (response.messages.resultCode === "Error") {
                const errText = response.messages.message?.[0]?.text || "Card validation failed";
                toast.error(errText);
                setLoading(false);
            } else {
                handleProcessPayment(response.opaqueData.dataValue, undefined, response.opaqueData);
            }
        });
    };

    const squareAppId = gatewaySettings.square.appId || import.meta.env.VITE_SQUARE_APP_ID || "sandbox-sq0idb-your-app-id";
    const squareLocationId = gatewaySettings.square.locationId || import.meta.env.VITE_SQUARE_LOCATION_ID || "sandbox-location-id";
    return (
        <div className="space-y-6">
            <CardContent className="space-y-6 px-0">
                {!hideAddress && (
                    /* Custom Address Collection / Auth Guard */
                    <div className="space-y-4">
                        {requireLoginForCheckout && !user ? (
                            <div id="checkout-auth-card" className="border-2 border-primary/20 rounded-xl p-5 bg-card shadow-sm space-y-4 animate-in fade-in-50 duration-300">
                                <div className="flex items-center gap-3 border-b pb-3">
                                    <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center text-primary flex-shrink-0">
                                        <Lock className="h-5 w-5" />
                                    </div>
                                    <div>
                                        <h3 className="font-bold text-base text-foreground">Sign In or Create Account to Continue</h3>
                                        <p className="text-xs text-muted-foreground">
                                            An account is required to place an order and track your shipping updates in real time.
                                        </p>
                                    </div>
                                </div>

                                <Tabs value={authTab} onValueChange={(v: any) => setAuthTab(v)} className="w-full">
                                    <TabsList className="grid grid-cols-2 w-full mb-4">
                                        <TabsTrigger value="signin" className="flex items-center gap-1.5 text-xs font-semibold py-2">
                                            <LogIn className="h-3.5 w-3.5" /> Sign In (Existing)
                                        </TabsTrigger>
                                        <TabsTrigger value="register" className="flex items-center gap-1.5 text-xs font-semibold py-2">
                                            <UserPlus className="h-3.5 w-3.5" /> Create Account (New)
                                        </TabsTrigger>
                                    </TabsList>

                                    {/* Sign In Tab */}
                                    <TabsContent value="signin" className="space-y-4 mt-0">
                                        <form onSubmit={handleInlineSignIn} className="space-y-3">
                                            <div className="space-y-1.5">
                                                <Label htmlFor="checkout-signin-email" className="text-xs font-medium">Email Address</Label>
                                                <Input
                                                    id="checkout-signin-email"
                                                    type="email"
                                                    placeholder="john@example.com"
                                                    value={authEmail}
                                                    onChange={(e) => setAuthEmail(e.target.value)}
                                                    required
                                                    autoComplete="email"
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <div className="flex justify-between items-center">
                                                    <Label htmlFor="checkout-signin-password" className="text-xs font-medium">Password</Label>
                                                    <Link to="/auth" className="text-[11px] text-primary hover:underline">Forgot password?</Link>
                                                </div>
                                                <div className="relative">
                                                    <Input
                                                        id="checkout-signin-password"
                                                        type={showAuthPassword ? "text" : "password"}
                                                        placeholder="••••••••"
                                                        value={authPassword}
                                                        onChange={(e) => setAuthPassword(e.target.value)}
                                                        required
                                                        autoComplete="current-password"
                                                    />
                                                    <button
                                                        type="button"
                                                        onClick={() => setShowAuthPassword(!showAuthPassword)}
                                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                                                        aria-label={showAuthPassword ? "Hide password" : "Show password"}
                                                    >
                                                        {showAuthPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                                    </button>
                                                </div>
                                            </div>
                                            <Button 
                                                type="submit" 
                                                disabled={authSubmitting} 
                                                className="w-full font-bold shadow-md hover:shadow-lg transition-all"
                                            >
                                                {authSubmitting ? (
                                                    <>
                                                        <Loader2 className="h-4 w-4 animate-spin mr-2" />
                                                        Signing in...
                                                    </>
                                                ) : (
                                                    <>
                                                        <LogIn className="h-4 w-4 mr-2" />
                                                        Sign In & Continue to Checkout
                                                    </>
                                                )}
                                            </Button>
                                            <p className="text-center text-xs text-muted-foreground pt-2">
                                                First time ordering?{" "}
                                                <button
                                                    type="button"
                                                    onClick={() => setAuthTab("register")}
                                                    className="text-primary font-semibold hover:underline cursor-pointer"
                                                >
                                                    Create an account here
                                                </button>
                                            </p>
                                        </form>
                                    </TabsContent>

                                    {/* Register Tab */}
                                    <TabsContent value="register" className="space-y-4 mt-0">
                                        <form onSubmit={handleInlineRegister} className="space-y-3">
                                            <div className="space-y-1.5">
                                                <Label htmlFor="checkout-reg-name" className="text-xs font-medium">Full Name</Label>
                                                <Input
                                                    id="checkout-reg-name"
                                                    placeholder="John Doe"
                                                    value={authFullName}
                                                    onChange={(e) => setAuthFullName(e.target.value)}
                                                    required
                                                    autoComplete="name"
                                                />
                                            </div>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                <div className="space-y-1.5">
                                                    <Label htmlFor="checkout-reg-email" className="text-xs font-medium">Email Address</Label>
                                                    <Input
                                                        id="checkout-reg-email"
                                                        type="email"
                                                        placeholder="john@example.com"
                                                        value={authEmail}
                                                        onChange={(e) => setAuthEmail(e.target.value)}
                                                        required
                                                        autoComplete="email"
                                                    />
                                                </div>
                                                <div className="space-y-1.5">
                                                    <Label htmlFor="checkout-reg-phone" className="text-xs font-medium">Phone Number</Label>
                                                    <Input
                                                        id="checkout-reg-phone"
                                                        type="tel"
                                                        placeholder="(305) 555-1234"
                                                        value={authPhone}
                                                        onChange={(e) => {
                                                            const raw = e.target.value.replace(/\D/g, "");
                                                            let formatted = raw;

                                                            if (raw.length > 3 && raw.length <= 6) {
                                                                formatted = `(${raw.slice(0, 3)}) ${raw.slice(3)}`;
                                                            } else if (raw.length > 6) {
                                                                formatted = `(${raw.slice(0, 3)}) ${raw.slice(3, 6)}-${raw.slice(6, 10)}`;
                                                            }

                                                            setAuthPhone(formatted);
                                                        }}
                                                        maxLength={14}
                                                        required
                                                        autoComplete="tel"
                                                    />
                                                </div>
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="checkout-reg-password" className="text-xs font-medium">Create Password</Label>
                                                <div className="relative">
                                                    <Input
                                                        id="checkout-reg-password"
                                                        type={showAuthPassword ? "text" : "password"}
                                                        placeholder="Minimum 6 characters"
                                                        value={authPassword}
                                                        onChange={(e) => setAuthPassword(e.target.value)}
                                                        required
                                                        minLength={6}
                                                        autoComplete="new-password"
                                                    />
                                                    <button
                                                        type="button"
                                                        onClick={() => setShowAuthPassword(!showAuthPassword)}
                                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                                                        aria-label={showAuthPassword ? "Hide password" : "Show password"}
                                                    >
                                                        {showAuthPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                                    </button>
                                                </div>
                                            </div>
                                            <Button 
                                                type="submit" 
                                                disabled={authSubmitting} 
                                                className="w-full font-bold shadow-md hover:shadow-lg transition-all"
                                            >
                                                {authSubmitting ? (
                                                    <>
                                                        <Loader2 className="h-4 w-4 animate-spin mr-2" />
                                                        Creating Account...
                                                    </>
                                                ) : (
                                                    <>
                                                        <UserPlus className="h-4 w-4 mr-2" />
                                                        Create Account & Continue
                                                    </>
                                                )}
                                            </Button>
                                            <p className="text-center text-xs text-muted-foreground pt-2">
                                                Already have an account?{" "}
                                                <button
                                                    type="button"
                                                    onClick={() => setAuthTab("signin")}
                                                    className="text-primary font-semibold hover:underline cursor-pointer"
                                                >
                                                    Sign in here
                                                </button>
                                            </p>
                                        </form>
                                    </TabsContent>
                                </Tabs>
                            </div>
                        ) : (
                            <div className="space-y-4">
                                <h3 className="text-sm font-semibold text-foreground/80">Shipping Address</h3>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="md:col-span-2 space-y-1.5">
                                        <Label htmlFor="full_name" className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                                            Full Name <span className="text-destructive">*</span>
                                        </Label>
                                        <Input 
                                            id="full_name" 
                                            placeholder="John Doe" 
                                            name="full_name" 
                                            value={addressState.full_name} 
                                            onChange={handleAddressInputChange} 
                                            required 
                                            autoComplete="name" 
                                        />
                                    </div>
                                    {!user && (
                                        <div className="md:col-span-2 space-y-1.5">
                                            <Label htmlFor="email" className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                                                Email Address <span className="text-destructive">*</span>
                                            </Label>
                                            <Input 
                                                id="email" 
                                                type="email" 
                                                placeholder="john@example.com" 
                                                name="email" 
                                                value={addressState.email} 
                                                onChange={handleAddressInputChange} 
                                                required 
                                                autoComplete="email" 
                                            />
                                            <p className="text-[10px] text-muted-foreground">We'll send your receipt and tracking info here.</p>
                                        </div>
                                    )}
                                    <div className="md:col-span-2 space-y-1.5">
                                        <Label htmlFor="line1" className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                                            Address Line 1 <span className="text-destructive">*</span>
                                        </Label>
                                        <Input 
                                            id="line1" 
                                            name="line1" 
                                            placeholder="123 Market St"
                                            value={addressState.line1} 
                                            onChange={(e) => handleStreetManualChange(e.target.value)} 
                                            required 
                                            autoComplete="address-line1" 
                                        />
                                    </div>
                                    <div className="md:col-span-2 space-y-1.5">
                                        <Label htmlFor="line2" className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                                            Suite / Apt (Optional)
                                        </Label>
                                        <Input 
                                            id="line2" 
                                            placeholder="Suite 400" 
                                            name="line2" 
                                            value={addressState.line2} 
                                            onChange={handleAddressInputChange} 
                                            autoComplete="address-line2" 
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="city" className="text-xs font-medium uppercase tracking-wider text-muted-foreground">City</Label>
                                        <Input 
                                            id="city" 
                                            placeholder="San Francisco" 
                                            name="city" 
                                            value={addressState.city} 
                                            onChange={handleAddressInputChange} 
                                            required 
                                            autoComplete="address-level2" 
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="state" className="text-xs font-medium uppercase tracking-wider text-muted-foreground">State</Label>
                                        <Input 
                                            id="state" 
                                            placeholder="CA" 
                                            name="state" 
                                            value={addressState.state} 
                                            onChange={handleAddressInputChange} 
                                            required 
                                            autoComplete="address-level1" 
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="postal_code" className="text-xs font-medium uppercase tracking-wider text-muted-foreground">ZIP Code</Label>
                                        <Input 
                                            id="postal_code" 
                                            placeholder="94103" 
                                            name="postal_code" 
                                            value={addressState.postal_code} 
                                            onChange={handleAddressInputChange} 
                                            required 
                                            autoComplete="postal-code" 
                                        />
                                    </div>
                                    <div className="space-y-1.5 opacity-70">
                                        <Label htmlFor="country" className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Country</Label>
                                        <Input id="country" value="US" readOnly className="bg-muted cursor-not-allowed" />
                                    </div>
                                </div>
                                {user && (
                                    <div className="flex items-center space-x-2 pt-2">
                                        <Checkbox 
                                            id="save-address" 
                                            checked={saveAddress} 
                                            onCheckedChange={(c) => setSaveAddress(c as boolean)} 
                                        />
                                        <Label htmlFor="save-address" className="text-sm text-muted-foreground font-normal cursor-pointer select-none">
                                            Save this address for future orders
                                        </Label>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {!hidePayment && (
                    <div className="space-y-4">
                        {/* RUO & Research Affiliation Gating Alert */}
                        {requireResearchAck && (
                            <div className="p-4 sm:p-5 rounded-xl border-l-4 border-destructive bg-destructive/5 space-y-4 text-left shadow-xs">
                                <div className="flex items-center gap-2 text-destructive font-bold text-xs uppercase tracking-wider">
                                    <AlertTriangle className="h-4 w-4" />
                                    Research Use Only (RUO) — Mandatory Acknowledgment
                                </div>

                                {/* Research Status Selector (Tagada Pay requirement: nothing pre-selected) */}
                                <div className="space-y-1.5">
                                    <Label htmlFor="checkout-research-status" className="text-xs font-semibold text-foreground flex items-center justify-between">
                                        <span>Research Affiliation / Status <span className="text-destructive">*</span></span>
                                        <span className="text-[10px] text-muted-foreground font-normal">Required for research order</span>
                                    </Label>
                                    <Select 
                                        value={researchStatus || undefined} 
                                        onValueChange={(val) => {
                                            setResearchStatus(val);
                                            try { sessionStorage.setItem("researcher_status", val); } catch(_) {}
                                        }}
                                    >
                                        <SelectTrigger id="checkout-research-status" className="h-10 text-xs bg-background border border-input text-foreground w-full">
                                            <SelectValue placeholder="Select your research status (e.g. Academic, CRO, Independent)..." />
                                        </SelectTrigger>
                                        <SelectContent className="z-[100002] bg-popover text-popover-foreground border shadow-2xl">
                                            <SelectItem value="independent_researcher" className="cursor-pointer text-xs py-2">
                                                Independent Scientific Researcher
                                            </SelectItem>
                                            <SelectItem value="academic_university" className="cursor-pointer text-xs py-2">
                                                Academic / University Research Laboratory
                                            </SelectItem>
                                            <SelectItem value="biotech_pharmaceutical" className="cursor-pointer text-xs py-2">
                                                Biotechnology / Commercial Laboratory
                                            </SelectItem>
                                            <SelectItem value="contract_research_org" className="cursor-pointer text-xs py-2">
                                                Contract Research Organization (CRO)
                                            </SelectItem>
                                            <SelectItem value="analytical_testing" className="cursor-pointer text-xs py-2">
                                                Analytical Chemistry & Quality Testing Lab
                                            </SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                                
                                <div className="space-y-3 pt-1">
                                    {/* Checkbox 1: Exact Tagada requirement: "Research use only, not for human consumption." */}
                                    <div className="flex items-start space-x-2.5">
                                        <Checkbox 
                                            id="checkout-ruo-ack" 
                                            checked={ackResearch} 
                                            onCheckedChange={(checked) => setAckResearch(checked === true)} 
                                            className="mt-0.5 flex-shrink-0"
                                        />
                                        <Label htmlFor="checkout-ruo-ack" className="text-xs text-muted-foreground font-normal leading-normal cursor-pointer select-none">
                                            <strong>Research use only, not for human consumption.</strong> I certify that all products in this order are exclusively for in-vitro laboratory research, analytical chemistry, or scientific testing, and will not be used in humans or animals.
                                        </Label>
                                    </div>

                                    {/* Checkbox 2: 21+ & Terms agreement */}
                                    <div className="flex items-start space-x-2.5">
                                        <Checkbox 
                                            id="checkout-terms-ack" 
                                            checked={ackTerms} 
                                            onCheckedChange={(checked) => setAckTerms(checked === true)} 
                                            className="mt-0.5 flex-shrink-0"
                                        />
                                        <Label htmlFor="checkout-terms-ack" className="text-xs text-muted-foreground font-normal leading-normal cursor-pointer select-none">
                                            I certify that I am at least <strong>21 years of age</strong> and have read and agree to the <Link to="/terms" target="_blank" className="text-primary hover:underline font-medium">Terms & Conditions</Link>.
                                        </Label>
                                    </div>
                                </div>
                            </div>
                        )}

                        <div className="flex items-center justify-between">
                            <h3 className="text-sm font-medium flex items-center gap-2">
                                <CardIcon className="h-4 w-4 text-primary" />
                                Payment Details
                            </h3>
                            <div className="flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md">
                                <ShieldCheck className="h-3 w-3" />
                                <span>256-Bit Encrypted</span>
                            </div>
                        </div>

                        <div className="bg-white dark:bg-card p-4 rounded-md border min-h-[120px]">
                            {/* Case A: Free Order ($0) */}
                            {amount === 0 ? (
                                <Button 
                                    className="w-full py-6 text-lg font-bold bg-green-600 hover:bg-green-700 text-white shadow-lg transition-all"
                                    onClick={() => handleProcessPayment()}
                                    disabled={loading || isCalculating || items.length === 0 || !shippingService || shippingCost === undefined || isResearchAckIncomplete}
                                >
                                    {loading ? (
                                        <Loader2 className="h-5 w-5 animate-spin mr-2" />
                                    ) : isResearchAckIncomplete ? (
                                        ackDisabledReason
                                    ) : (
                                        "Complete Free Order"
                                    )}
                                </Button>
                            ) : activeProvider === "square" ? (
                                /* Case B: Square Payments SDK */
                                squareAppId.includes("your-app-id") || squareLocationId.includes("location-id") ? (
                                    <div className="flex flex-col items-center justify-center text-center p-4 text-muted-foreground bg-muted/40 rounded-lg">
                                        <p className="font-semibold text-foreground">Card Processing Unavailable</p>
                                        <p className="text-sm">Card processing is temporarily unavailable. Please choose another payment method or contact support.</p>
                                    </div>
                                ) : (
                                    <PaymentForm
                                        applicationId={squareAppId}
                                        locationId={squareLocationId}
                                        cardTokenizeResponseReceived={((token: any) => {
                                            if (typeof window !== 'undefined' && (window as any).dataLayer) {
                                                (window as any).dataLayer.push({
                                                    event: 'click_pay_button',
                                                    event_category: 'ecommerce',
                                                    event_label: 'Square Checkout',
                                                    value: amount,
                                                    currency: 'USD'
                                                });
                                            }
                                            if (token.status === "OK") {
                                                handleProcessPayment(token.token);
                                            } else {
                                                toast.error(token.errors?.[0]?.message || "Could not validate card");
                                            }
                                        }) as any}
                                    >
                                        <SquareCreditCard 
                                            buttonProps={{
                                                css: {
                                                    backgroundColor: (isCalculating || !shippingService || shippingCost === undefined || isResearchAckIncomplete) ? '#cccccc' : 'hsl(var(--primary))',
                                                    color: '#fff',
                                                    cursor: (isCalculating || !shippingService || shippingCost === undefined || isResearchAckIncomplete) ? 'not-allowed' : 'pointer',
                                                    pointerEvents: (isCalculating || !shippingService || shippingCost === undefined || isResearchAckIncomplete) ? 'none' : 'auto',
                                                    fontFamily: 'Inter, sans-serif',
                                                    '&:hover': {
                                                        backgroundColor: (isCalculating || !shippingService || shippingCost === undefined || isResearchAckIncomplete) ? '#cccccc' : 'hsl(var(--primary) / 0.9)',
                                                    }
                                                }
                                            }}
                                        >
                                            {isCalculating 
                                                ? "Calculating Shipping..." 
                                                : !shippingService || shippingCost === undefined 
                                                    ? "Select Shipping Method" 
                                                    : isResearchAckIncomplete
                                                        ? ackDisabledReason
                                                        : `Pay $${amount.toFixed(2)}`
                                            }
                                        </SquareCreditCard>
                                    </PaymentForm>
                                )
                            ) : activeProvider === "tagadapay" ? (
                                /* Case Tagada: TagadaPay Tokenized 3DS Card Checkout */
                                <TagadaCheckout
                                    amount={amount}
                                    config={gatewaySettings.tagadapay}
                                    loading={loading}
                                    disabled={isCalculating || !shippingService || shippingCost === undefined || isResearchAckIncomplete}
                                    disabledReason={
                                        isCalculating
                                            ? "Calculating Shipping..."
                                            : !shippingService || shippingCost === undefined
                                                ? "Select Shipping Method"
                                                : isResearchAckIncomplete
                                                    ? ackDisabledReason
                                                    : undefined
                                    }
                                    onTokenized={async (tagadaToken) => {
                                        return await handleProcessPayment(tagadaToken);
                                    }}
                                />
                            ) : activeProvider === "veyra" ? (
                                /* Case Veyra: Veyra Hosted Fields 3DS Card Checkout */
                                <VeyraCheckout
                                    amount={amount}
                                    config={gatewaySettings.veyra}
                                    customerEmail={user ? user.email : addressState.email}
                                    shippingAddress={{
                                        firstName: addressState.full_name.split(' ')[0] || '',
                                        lastName: addressState.full_name.split(' ').slice(1).join(' ') || '',
                                        addressLine1: addressState.line1,
                                        addressLine2: addressState.line2,
                                        locality: addressState.city,
                                        administrativeDistrictLevel1: addressState.state,
                                        postalCode: addressState.postal_code,
                                        country: addressState.country || 'US',
                                        phone: addressState.phone || ''
                                    }}
                                    billingAddress={{
                                        name: addressState.full_name,
                                        email: user ? user.email : addressState.email,
                                        phone: addressState.phone || '',
                                        line1: addressState.line1,
                                        city: addressState.city,
                                        state: addressState.state,
                                        postal_code: addressState.postal_code,
                                        country: addressState.country || 'US'
                                    }}
                                    loading={loading}
                                    disabled={isCalculating || !shippingService || shippingCost === undefined || isResearchAckIncomplete}
                                    disabledReason={
                                        isCalculating
                                            ? "Calculating Shipping..."
                                            : !shippingService || shippingCost === undefined
                                                ? "Select Shipping Method"
                                                : isResearchAckIncomplete
                                                    ? ackDisabledReason
                                                    : undefined
                                    }
                                    onTokenized={async (tokenIntentId, sessionId, cardSummary) => {
                                        return await handleProcessPayment(tokenIntentId, undefined, undefined, undefined, { sessionId, basis_theory_token_intent_id: tokenIntentId, cardSummary });
                                    }}
                                />
                            ) : activeProvider === "thix" ? (
                                /* Case 3thix: 3thix Payment Platform (pay.3thix.com) */
                                <ThixCheckout
                                    amount={amount}
                                    config={gatewaySettings.thix}
                                    customerEmail={user ? user.email : addressState.email}
                                    shippingAddress={{
                                        firstName: addressState.full_name.split(' ')[0] || '',
                                        lastName: addressState.full_name.split(' ').slice(1).join(' ') || '',
                                        addressLine1: addressState.line1,
                                        addressLine2: addressState.line2,
                                        locality: addressState.city,
                                        administrativeDistrictLevel1: addressState.state,
                                        postalCode: addressState.postal_code,
                                        country: addressState.country || 'US',
                                        phone: addressState.phone || ''
                                    }}
                                    billingAddress={{
                                        name: addressState.full_name,
                                        email: user ? user.email : addressState.email,
                                        phone: addressState.phone || '',
                                        line1: addressState.line1,
                                        city: addressState.city,
                                        state: addressState.state,
                                        postal_code: addressState.postal_code,
                                        country: addressState.country || 'US'
                                    }}
                                    items={items.map(item => ({
                                        name: `${item.variant.product.name} (${item.variant.vial_type.name})`,
                                        quantity: item.quantity,
                                        price: item.variant.price
                                    }))}
                                    loading={loading}
                                    disabled={isCalculating || !shippingService || shippingCost === undefined || isResearchAckIncomplete}
                                    disabledReason={
                                        isCalculating
                                            ? "Calculating Shipping..."
                                            : !shippingService || shippingCost === undefined
                                                ? "Select Shipping Method"
                                                : isResearchAckIncomplete
                                                    ? ackDisabledReason
                                                    : undefined
                                    }
                                    onCreateDraftOrder={async () => {
                                        return await createDraftOrder();
                                    }}
                                    onPaymentSuccess={async (intentId: string, orderId?: string) => {
                                        return await handleProcessPayment(undefined, intentId, undefined, undefined, { intentId, orderId });
                                    }}
                                />
                            ) : activeProvider === "stripe" ? (
                                /* Case C: Stripe Elements */
                                stripePromise && stripeClientSecret ? (
                                    <Elements 
                                        stripe={stripePromise} 
                                        options={{ 
                                            clientSecret: stripeClientSecret,
                                            appearance: { theme: 'stripe' }
                                        }}
                                    >
                                        <StripeFormInner
                                            amount={amount}
                                            loading={loading}
                                            setLoading={setLoading}
                                            isCalculating={isCalculating}
                                            shippingService={shippingService}
                                            shippingCost={shippingCost}
                                            requireResearchAck={requireResearchAck}
                                            ackResearch={ackResearch}
                                            ackTerms={ackTerms}
                                            researchStatus={researchStatus}
                                            onSuccess={async (intentId) => {
                                                await handleProcessPayment(undefined, intentId);
                                            }}
                                        />
                                    </Elements>
                                ) : (
                                    <div className="flex items-center justify-center p-6 text-muted-foreground text-sm">
                                        <Loader2 className="h-5 w-5 animate-spin mr-2" />
                                        Preparing secure Stripe checkout...
                                    </div>
                                )
                            ) : (activeProvider === "authorizenet" && gatewaySettings.authorizenet.clientKey && gatewaySettings.authorizenet.clientKey.length > 20) ? (
                                /* Case D: Authorize.Net Accept.js Form */
                                <form onSubmit={handleAuthorizeNetSubmit} className="space-y-4 text-left">
                                    <div className="space-y-3">
                                        <div className="space-y-1.5">
                                            <Label htmlFor="authnet_card" className="text-xs">Card Number</Label>
                                            <Input
                                                id="authnet_card"
                                                placeholder="4000 1234 5678 9010"
                                                value={cardData.number}
                                                onChange={(e) => setCardData({ ...cardData, number: e.target.value })}
                                                required
                                                maxLength={19}
                                            />
                                        </div>
                                        <div className="grid grid-cols-3 gap-2">
                                            <div className="space-y-1.5">
                                                <Label htmlFor="authnet_month" className="text-xs">Month (MM)</Label>
                                                <Input
                                                    id="authnet_month"
                                                    placeholder="12"
                                                    value={cardData.expMonth}
                                                    onChange={(e) => setCardData({ ...cardData, expMonth: e.target.value })}
                                                    required
                                                    maxLength={2}
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="authnet_year" className="text-xs">Year (YY/YYYY)</Label>
                                                <Input
                                                    id="authnet_year"
                                                    placeholder="28"
                                                    value={cardData.expYear}
                                                    onChange={(e) => setCardData({ ...cardData, expYear: e.target.value })}
                                                    required
                                                    maxLength={4}
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="authnet_cvv" className="text-xs">CVV</Label>
                                                <Input
                                                    id="authnet_cvv"
                                                    placeholder="123"
                                                    value={cardData.cvv}
                                                    onChange={(e) => setCardData({ ...cardData, cvv: e.target.value })}
                                                    required
                                                    maxLength={4}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                    <Button
                                        type="submit"
                                        disabled={isCalculating || !shippingService || shippingCost === undefined || isResearchAckIncomplete || loading}
                                        className="w-full py-6 text-base font-bold shadow-md"
                                    >
                                        {loading ? (
                                            <>
                                                <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                                                Processing Card Payment...
                                            </>
                                        ) : isCalculating ? (
                                            "Calculating Shipping..."
                                        ) : !shippingService || shippingCost === undefined ? (
                                            "Select Shipping Method"
                                        ) : isResearchAckIncomplete ? (
                                            ackDisabledReason
                                        ) : (
                                            `Pay $${amount.toFixed(2)} with Card`
                                        )}
                                    </Button>
                                </form>
                            ) : activeProvider === "nmi" ? (
                                /* Case E: NMI (Network Merchants Inc.) Direct Card Form */
                                <form onSubmit={(e) => {
                                    e.preventDefault();
                                    if (requireResearchAck) {
                                        if (!researchStatus) {
                                            toast.error("Please select your research status or affiliation.");
                                            return;
                                        }
                                        if (!ackResearch || !ackTerms) {
                                            toast.error("Please acknowledge terms before proceeding.");
                                            return;
                                        }
                                    }
                                    if (!shippingService || shippingCost === undefined) {
                                        toast.error("Please select a shipping method before paying.");
                                        return;
                                    }
                                    handleProcessPayment();
                                }} className="space-y-4 text-left">
                                    <div className="space-y-3">
                                        <div className="space-y-1.5">
                                            <Label htmlFor="nmi_card" className="text-xs">Card Number</Label>
                                            <Input
                                                id="nmi_card"
                                                placeholder="4000 1234 5678 9010"
                                                value={cardData.number}
                                                onChange={(e) => setCardData({ ...cardData, number: e.target.value })}
                                                required
                                                maxLength={19}
                                            />
                                        </div>
                                        <div className="grid grid-cols-3 gap-2">
                                            <div className="space-y-1.5">
                                                <Label htmlFor="nmi_month" className="text-xs">Month (MM)</Label>
                                                <Input
                                                    id="nmi_month"
                                                    placeholder="12"
                                                    value={cardData.expMonth}
                                                    onChange={(e) => setCardData({ ...cardData, expMonth: e.target.value })}
                                                    required
                                                    maxLength={2}
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="nmi_year" className="text-xs">Year (YY/YYYY)</Label>
                                                <Input
                                                    id="nmi_year"
                                                    placeholder="28"
                                                    value={cardData.expYear}
                                                    onChange={(e) => setCardData({ ...cardData, expYear: e.target.value })}
                                                    required
                                                    maxLength={4}
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="nmi_cvv" className="text-xs">CVV</Label>
                                                <Input
                                                    id="nmi_cvv"
                                                    placeholder="123"
                                                    value={cardData.cvv}
                                                    onChange={(e) => setCardData({ ...cardData, cvv: e.target.value })}
                                                    required
                                                    maxLength={4}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                    <Button
                                        type="submit"
                                        disabled={isCalculating || !shippingService || shippingCost === undefined || isResearchAckIncomplete || loading}
                                        className="w-full py-6 text-base font-bold shadow-md"
                                    >
                                        {loading ? (
                                            <>
                                                <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                                                Processing Card Payment...
                                            </>
                                        ) : isCalculating ? (
                                            "Calculating Shipping..."
                                        ) : !shippingService || shippingCost === undefined ? (
                                            "Select Shipping Method"
                                        ) : isResearchAckIncomplete ? (
                                            ackDisabledReason
                                        ) : (
                                            `Pay $${amount.toFixed(2)} with Card`
                                        )}
                                    </Button>
                                </form>
                            ) : activeProvider === "paypal" ? (
                                /* Case F: PayPal Checkout & Wallet */
                                <div className="space-y-4">
                                    <div ref={paypalContainerRef} className="min-h-[150px] flex items-center justify-center">
                                        {!paypalSdkLoaded && (
                                            <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                                <Loader2 className="h-4 w-4 animate-spin" />
                                                Loading PayPal checkout...
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ) : activeProvider === "clover" ? (
                                /* Case G: Clover Direct Secure Card Form */
                                <div className="space-y-4 text-left">
                                    <div className="space-y-3">
                                        <div className="space-y-1.5">
                                            <Label htmlFor="clover_card" className="text-xs">Card Number</Label>
                                            <Input
                                                id="clover_card"
                                                placeholder="Card Number"
                                                value={cardData.number}
                                                onChange={(e) => setCardData({ ...cardData, number: e.target.value })}
                                                required
                                            />
                                        </div>
                                        <div className="grid grid-cols-3 gap-2">
                                            <div className="space-y-1.5">
                                                <Label htmlFor="clover_month" className="text-xs">MM</Label>
                                                <Input
                                                    id="clover_month"
                                                    placeholder="MM"
                                                    value={cardData.expMonth}
                                                    onChange={(e) => setCardData({ ...cardData, expMonth: e.target.value })}
                                                    required
                                                    maxLength={2}
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="clover_year" className="text-xs">YY</Label>
                                                <Input
                                                    id="clover_year"
                                                    placeholder="YY"
                                                    value={cardData.expYear}
                                                    onChange={(e) => setCardData({ ...cardData, expYear: e.target.value })}
                                                    required
                                                    maxLength={2}
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <Label htmlFor="clover_cvv" className="text-xs">CVV</Label>
                                                <Input
                                                    id="clover_cvv"
                                                    placeholder="CVV"
                                                    value={cardData.cvv}
                                                    onChange={(e) => setCardData({ ...cardData, cvv: e.target.value })}
                                                    required
                                                    maxLength={4}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                    <Button
                                        onClick={() => handleProcessPayment("clv_card_token_sim")}
                                        disabled={isCalculating || !shippingService || shippingCost === undefined || isResearchAckIncomplete || loading}
                                        className="w-full py-6 text-base font-bold shadow-md"
                                    >
                                        {loading ? (
                                            <>
                                                <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                                                Processing with Clover...
                                            </>
                                        ) : isCalculating ? (
                                            "Calculating Shipping..."
                                        ) : !shippingService || shippingCost === undefined ? (
                                            "Select Shipping Method"
                                        ) : isResearchAckIncomplete ? (
                                            ackDisabledReason
                                        ) : (
                                            `Pay $${amount.toFixed(2)} with Clover`
                                        )}
                                    </Button>
                                </div>
                            ) : (activeProvider === "manual_terminal" || activeProvider === "offline_card" || activeProvider === "relay" || activeProvider === "authorizenet") ? (
                                /* Case H: Smart Manual Virtual Terminal / Offline Card Processing Form */
                                <SmartCreditCardForm
                                    cardData={cardData}
                                    onChange={setCardData}
                                    onSubmit={handleProcessPayment}
                                    loading={loading}
                                    disabled={isCalculating || !shippingService || shippingCost === undefined || isResearchAckIncomplete}
                                    disabledReason={
                                        isCalculating
                                            ? "Calculating Shipping..."
                                            : !shippingService || shippingCost === undefined
                                                ? "Select Shipping Method"
                                                : isResearchAckIncomplete
                                                    ? ackDisabledReason
                                                    : undefined
                                    }
                                    amount={amount}
                                    instructions={activeProvider === "relay" ? ("Pay securely with Credit Card. Transactions will appear as '" + (gatewaySettings.relay?.statementDescriptor || "LIV LIFE* LIFESTYLE") + "' on your billing statement.") : activeProvider === "authorizenet" ? "Pay securely with Credit / Debit Card. All transactions are 256-bit SSL encrypted." : (gatewaySettings.manual_terminal?.instructions || "Pay securely with Credit Card. Your card details will be vaulted and verified upon order processing.")}
                                    submitButtonText={`Submit Order ($${amount.toFixed(2)})`}
                                />
                            ) : (


                                /* Case H: Manual / P2P / Zelle / Cash App */
                                <div className="space-y-4 text-left">
                                    <P2PPaymentDisplay
                                        orderMemoCode={draftOrderMemo}
                                        amount={amount}

                                        selectedMethod={selectedP2PMethod}
                                        onSelectMethod={setSelectedP2PMethod}
                                        settings={gatewaySettings.p2p}
                                    />

                                    <Button
                                        className="w-full py-6 text-base font-bold shadow-md bg-purple-600 hover:bg-purple-700 text-white"
                                        disabled={isCalculating || !shippingService || shippingCost === undefined || isResearchAckIncomplete || loading}
                                        onClick={() => handleProcessPayment()}
                                    >
                                        {loading ? (
                                            <>
                                                <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                                                Creating Order & Displaying Proof Upload...
                                            </>
                                        ) : isCalculating ? (
                                            "Calculating Shipping..."
                                        ) : !shippingService || shippingCost === undefined ? (
                                            "Select Shipping Method"
                                        ) : isResearchAckIncomplete ? (
                                            ackDisabledReason
                                        ) : (
                                            `Place Order & Pay via ${selectedP2PMethod.toUpperCase()} ($${amount.toFixed(2)})`
                                        )}
                                    </Button>
                                </div>

                            )}
                        </div>
                    </div>
                )}
            </CardContent>

            {loading && (
                <div className="absolute inset-0 bg-background/60 backdrop-blur-xs flex items-center justify-center z-20 rounded-lg">
                    <div className="flex flex-col items-center bg-card p-6 rounded-xl shadow-xl border">
                        <Loader2 className="h-8 w-8 animate-spin text-primary mb-2" />
                        <span className="text-sm font-semibold">Processing Secure Payment...</span>
                        <span className="text-xs text-muted-foreground mt-1">Please do not close this window</span>
                    </div>
                </div>
            )}
        </div>
    );
};

export default UniversalCheckout;
