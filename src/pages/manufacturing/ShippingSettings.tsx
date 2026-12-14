import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { Loader2, Package, Save, Eye, EyeOff, AlertCircle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AddressAutocomplete } from "@/components/shipping/AddressAutocomplete";

interface CarrierSettings {
    id: string;
    carrier: string;
    is_active: boolean;
    is_production: boolean;
    client_id: string | null;
    client_secret: string | null;
    account_number: string | null;
    api_key: string | null;
    meter_number: string | null;
    api_url: string | null;
    tracking_client_id: string | null;
    tracking_client_secret: string | null;
    default_service_code: string | null;
    default_package_type: string | null;
    shipper_name: string | null;
    shipper_address: any;
    shipper_phone: string | null;
    shipper_email: string | null;
    config: any;
}

interface CarrierFormProps {
    carrier: CarrierSettings;
    saving: boolean;
    onSave: (formData: CarrierSettings) => Promise<boolean>;
    onToggleActive: (carrierName: string, checked: boolean) => Promise<void>;
    onToggleProduction: (carrierName: string, checked: boolean, nextApiUrl?: string) => Promise<void>;
}

const CarrierForm = ({
    carrier,
    saving,
    onSave,
    onToggleActive,
    onToggleProduction,
}: CarrierFormProps) => {
    const [formData, setFormData] = useState<CarrierSettings>(carrier);
    const [showSecret, setShowSecret] = useState(false);
    const [showTrackSecret, setShowTrackSecret] = useState(false);
    const [isDirty, setIsDirty] = useState(false);

    useEffect(() => {
        if (!isDirty) {
            setFormData(carrier);
        }
    }, [carrier, isDirty]);

    const handleChange = (field: keyof CarrierSettings, value: any) => {
        setIsDirty(true);
        setFormData(prev => ({ ...prev, [field]: value }));
    };

    const handleAddressChange = (field: string | any, value?: string) => {
        setIsDirty(true);
        if (typeof field === 'object' && !value) {
            setFormData(prev => ({
                ...prev,
                shipper_address: {
                    ...(prev.shipper_address || {}),
                    ...field
                }
            }));
            return;
        }

        setFormData(prev => ({
            ...prev,
            shipper_address: {
                ...(prev.shipper_address || {}),
                [field]: value
            }
        }));
    };

    const handleSaveClick = async () => {
        const success = await onSave(formData);
        if (success) {
            setIsDirty(false);
        }
    };

    return (
        <div className="space-y-6">
            {/* Status Section */}
            <Card>
                <CardHeader>
                    <div className="flex items-center justify-between">
                        <div>
                            <CardTitle className="flex items-center gap-2">
                                <Package className="h-5 w-5" />
                                {carrier.carrier} Configuration
                            </CardTitle>
                            <CardDescription>
                                Configure API credentials and settings for {carrier.carrier}
                            </CardDescription>
                        </div>
                        <div className="flex items-center gap-4">
                            <Badge variant={formData.is_active ? "default" : "secondary"}>
                                {formData.is_active ? "Active" : "Inactive"}
                            </Badge>
                            <Badge variant={formData.is_production ? "destructive" : "outline"}>
                                {formData.is_production ? "Production" : "Sandbox"}
                            </Badge>
                        </div>
                    </div>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                            <Label>Enable {carrier.carrier}</Label>
                            <p className="text-sm text-muted-foreground">
                                Activate this carrier for shipping
                            </p>
                        </div>
                        <Switch
                            checked={formData.is_active}
                            onCheckedChange={(checked) => {
                                setFormData(prev => ({ ...prev, is_active: checked }));
                                onToggleActive(carrier.carrier, checked);
                            }}
                        />
                    </div>

                    <Separator />

                    <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                            <Label>Production Mode</Label>
                            <p className="text-sm text-muted-foreground">
                                Use production API (charges real money)
                            </p>
                        </div>
                        <Switch
                            checked={formData.is_production}
                            onCheckedChange={(checked) => {
                                const autoApiUrl =
                                    carrier.carrier === "FEDEX"
                                        ? checked
                                            ? "https://apis.fedex.com"
                                            : "https://apis-sandbox.fedex.com"
                                        : carrier.carrier === "UPS"
                                        ? checked
                                            ? "https://onlinetools.ups.com/api"
                                            : "https://wwwcie.ups.com/api"
                                        : undefined;

                                setFormData(prev => ({
                                    ...prev,
                                    is_production: checked,
                                    ...(autoApiUrl ? { api_url: autoApiUrl } : {}),
                                }));
                                onToggleProduction(carrier.carrier, checked, autoApiUrl);
                            }}
                        />
                    </div>

                    {!formData.is_production && (
                        <Alert>
                            <AlertCircle className="h-4 w-4" />
                            <AlertDescription>
                                Sandbox mode is active. No real charges will be made.
                            </AlertDescription>
                        </Alert>
                    )}
                </CardContent>
            </Card>

            {/* API Credentials */}
            <Card>
                <CardHeader>
                    <CardTitle>API Credentials</CardTitle>
                    <CardDescription>
                        Enter your {carrier.carrier} API credentials
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="grid gap-4">
                        {carrier.carrier !== "SHIPPO" && (
                            <div className="space-y-2">
                                <Label htmlFor={`${carrier.carrier}_client_id`}>Client ID (Shipping)</Label>
                                <Input
                                    id={`${carrier.carrier}_client_id`}
                                    name={`${carrier.carrier}_client_id`}
                                    autoComplete="off"
                                    value={formData.client_id || ""}
                                    onChange={(e) => handleChange('client_id', e.target.value)}
                                    placeholder="Enter client ID"
                                />
                            </div>
                        )}

                        {carrier.carrier !== "SHIPPO" && (
                            <div className="space-y-2">
                                <Label htmlFor={`${carrier.carrier}_client_secret`}>Client Secret (Shipping)</Label>
                                <div className="relative">
                                    <Input
                                        id={`${carrier.carrier}_client_secret`}
                                        name={`${carrier.carrier}_client_secret`}
                                        autoComplete="new-password"
                                        type={showSecret ? "text" : "password"}
                                        value={formData.client_secret || ""}
                                        onChange={(e) => handleChange('client_secret', e.target.value)}
                                        placeholder="Enter client secret"
                                        className="pr-10"
                                    />
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="absolute right-0 top-0 h-full"
                                        onClick={() => setShowSecret(prev => !prev)}
                                    >
                                        {showSecret ? (
                                            <EyeOff className="h-4 w-4" />
                                        ) : (
                                            <Eye className="h-4 w-4" />
                                        )}
                                    </Button>
                                </div>
                            </div>
                        )}

                        {carrier.carrier === "SHIPPO" && (
                            <div className="space-y-2">
                                <Label htmlFor={`${carrier.carrier}_api_token`}>Shippo API Token</Label>
                                <div className="relative">
                                    <Input
                                        id={`${carrier.carrier}_api_token`}
                                        name={`${carrier.carrier}_api_token`}
                                        autoComplete="new-password"
                                        type={showSecret ? "text" : "password"}
                                        value={formData.api_key || ""}
                                        onChange={(e) => handleChange('api_key', e.target.value)}
                                        placeholder="shippo_test_..."
                                        className="pr-10"
                                    />
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="absolute right-0 top-0 h-full"
                                        onClick={() => setShowSecret(prev => !prev)}
                                    >
                                        {showSecret ? (
                                            <EyeOff className="h-4 w-4" />
                                        ) : (
                                            <Eye className="h-4 w-4" />
                                        )}
                                    </Button>
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    Use your {formData.is_production ? 'Live' : 'Test'} token from the Shippo dashboard.
                                </p>
                            </div>
                        )}

                        {carrier.carrier === "FEDEX" && (
                            <>
                                <div className="space-y-2">
                                    <Label htmlFor={`${carrier.carrier}_tracking_client_id`}>Tracking Client ID (Optional)</Label>
                                    <Input
                                        id={`${carrier.carrier}_tracking_client_id`}
                                        name={`${carrier.carrier}_tracking_client_id`}
                                        autoComplete="off"
                                        value={formData.tracking_client_id || ""}
                                        onChange={(e) => handleChange('tracking_client_id', e.target.value)}
                                        placeholder="Enter tracking-specific client ID"
                                    />
                                    <p className="text-xs text-muted-foreground">
                                        Use this if your tracking credentials are different from shipping
                                    </p>
                                </div>

                                <div className="space-y-2">
                                    <Label htmlFor={`${carrier.carrier}_tracking_client_secret`}>Tracking Client Secret (Optional)</Label>
                                    <div className="relative">
                                        <Input
                                            id={`${carrier.carrier}_tracking_client_secret`}
                                            name={`${carrier.carrier}_tracking_client_secret`}
                                            autoComplete="new-password"
                                            type={showTrackSecret ? "text" : "password"}
                                            value={formData.tracking_client_secret || ""}
                                            onChange={(e) => handleChange('tracking_client_secret', e.target.value)}
                                            placeholder="Enter tracking-specific client secret"
                                            className="pr-10"
                                        />
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            className="absolute right-0 top-0 h-full"
                                            onClick={() => setShowTrackSecret(prev => !prev)}
                                        >
                                            {showTrackSecret ? (
                                                <EyeOff className="h-4 w-4" />
                                            ) : (
                                                <Eye className="h-4 w-4" />
                                            )}
                                        </Button>
                                    </div>
                                </div>
                            </>
                        )}

                        {carrier.carrier !== "SHIPPO" && (
                            <div className="space-y-2">
                                <Label htmlFor={`${carrier.carrier}_account_number`}>Account Number</Label>
                                <Input
                                    id={`${carrier.carrier}_account_number`}
                                    name={`${carrier.carrier}_account_number`}
                                    autoComplete="off"
                                    value={formData.account_number || ""}
                                    onChange={(e) => handleChange('account_number', e.target.value)}
                                    placeholder="Enter account number"
                                />
                            </div>
                        )}


                        {carrier.carrier === "FEDEX" && (
                            <div className="space-y-2">
                                <Label htmlFor="meter_number">Meter Number (Optional)</Label>
                                <Input
                                    id="meter_number"
                                    value={formData.meter_number || ""}
                                    onChange={(e) => handleChange('meter_number', e.target.value)}
                                    placeholder="Enter meter number (not required for modern API)"
                                />
                                <p className="text-xs text-muted-foreground">
                                    Meter number is optional in recent FedEx REST API versions
                                </p>
                            </div>
                        )}

                        <div className="space-y-2">
                            <Label htmlFor="api_url">API URL</Label>
                            <Input
                                id="api_url"
                                value={formData.api_url || ""}
                                onChange={(e) => handleChange('api_url', e.target.value)}
                                placeholder="https://api.carrier.com"
                            />
                            <p className="text-xs text-muted-foreground">
                                {formData.is_production ? "Production API URL" : "Sandbox API URL"}
                            </p>
                        </div>
                    </div>
                </CardContent>
            </Card>

            {/* Shipper Information */}
            <Card>
                <CardHeader>
                    <CardTitle>Shipper Information</CardTitle>
                    <CardDescription>
                        Your company's shipping address and contact info
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="grid gap-4">
                        <div className="space-y-2">
                            <Label htmlFor="shipper_name">Company Name</Label>
                            <Input
                                id="shipper_name"
                                value={formData.shipper_name || ""}
                                onChange={(e) => handleChange('shipper_name', e.target.value)}
                                placeholder="Liv Well Research Labs"
                            />
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="address_line1">Address Line 1</Label>
                            <AddressAutocomplete
                                value={formData.shipper_address?.line1 || ""}
                                onChange={(val) => handleAddressChange('line1', val)}
                                onSelectAddress={(addr) => handleAddressChange(addr)}
                                placeholder="Start typing your address..."
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor="city">City</Label>
                                <Input
                                    id="city"
                                    value={formData.shipper_address?.city || ""}
                                    onChange={(e) => handleAddressChange('city', e.target.value)}
                                    placeholder="Pompano Beach"
                                />
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="state">State</Label>
                                <Input
                                    id="state"
                                    value={formData.shipper_address?.state || formData.shipper_address?.state_code || ""}
                                    onChange={(e) => handleAddressChange('state', e.target.value.toUpperCase())}
                                    placeholder="FL"
                                    maxLength={2}
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor="zip">ZIP Code</Label>
                                <Input
                                    id="zip"
                                    value={formData.shipper_address?.zip || formData.shipper_address?.postal_code || ""}
                                    onChange={(e) => handleAddressChange('zip', e.target.value)}
                                    placeholder="33069"
                                />
                            </div>

                            <div className="space-y-2 opacity-70">
                                <Label htmlFor="country">Country</Label>
                                <Input
                                    id="country"
                                    value="US"
                                    readOnly
                                    className="bg-muted cursor-not-allowed"
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="shipper_phone">Phone</Label>
                            <Input
                                id="shipper_phone"
                                value={formData.shipper_phone || ""}
                                onChange={(e) => handleChange('shipper_phone', e.target.value)}
                                placeholder="1234567890"
                            />
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="shipper_email">Email</Label>
                            <Input
                                id="shipper_email"
                                type="email"
                                value={formData.shipper_email || ""}
                                onChange={(e) => handleChange('shipper_email', e.target.value)}
                                placeholder="shipping@livwellresearch.com"
                            />
                        </div>
                    </div>
                </CardContent>
            </Card>

            {/* Default Settings */}
            <Card>
                <CardHeader>
                    <CardTitle>Default Settings</CardTitle>
                    <CardDescription>
                        Default service and package type
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <Label htmlFor="default_service_code">Default Service Code</Label>
                            <Input
                                id="default_service_code"
                                value={formData.default_service_code || ""}
                                onChange={(e) => handleChange('default_service_code', e.target.value)}
                                placeholder={carrier.carrier === "UPS" ? "03 (Ground)" : "FEDEX_2_DAY"}
                            />
                            <p className="text-xs text-muted-foreground">
                                {carrier.carrier === "UPS" && "UPS: 01=Next Day, 02=2nd Day, 03=Ground"}
                                {carrier.carrier === "FEDEX" && "FedEx: FEDEX_2_DAY, STANDARD_OVERNIGHT, PRIORITY_OVERNIGHT"}
                            </p>
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="default_package_type">Default Package Type</Label>
                            <Input
                                id="default_package_type"
                                value={formData.default_package_type || ""}
                                onChange={(e) => handleChange('default_package_type', e.target.value)}
                                placeholder="02 (Package)"
                            />
                        </div>
                    </div>

                    {carrier.carrier === "SHIPPO" && (
                        <>
                            <Separator className="my-4" />
                            <div className="space-y-4">
                                <h4 className="text-sm font-medium">Shippo Specific Settings</h4>
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-2">
                                        <Label htmlFor="label_format">Default Label Format</Label>
                                        <Select
                                            value={formData.config?.label_file_type || "PDF"}
                                            onValueChange={(val) => handleChange('config', { ...formData.config, label_file_type: val })}
                                        >
                                            <SelectTrigger id="label_format">
                                                <SelectValue placeholder="Select label format" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="PDF">PDF (Letter Size)</SelectItem>
                                                <SelectItem value="PDF_4x6">PDF (Thermal 4x6)</SelectItem>
                                                <SelectItem value="ZPLII">ZPL (Thermal)</SelectItem>
                                                <SelectItem value="PNG">PNG Image</SelectItem>
                                            </SelectContent>
                                        </Select>
                                        <p className="text-xs text-muted-foreground">
                                            Choose PDF (Letter) for standard paper or PDF (Thermal 4x6)/ZPL for label printers.
                                        </p>
                                    </div>
                                </div>
                            </div>
                        </>
                    )}
                </CardContent>
            </Card>

            {/* Save Button */}
            <div className="flex justify-end">
                <Button
                    onClick={handleSaveClick}
                    disabled={saving}
                    size="lg"
                >
                    {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    <Save className="mr-2 h-4 w-4" />
                    Save {carrier.carrier} Settings
                </Button>
            </div>
        </div>
    );
};

const ShippingSettings = () => {
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [carriers, setCarriers] = useState<CarrierSettings[]>([]);
    const [selectedCarrier, setSelectedCarrier] = useState<string>("FEDEX");

    useEffect(() => {
        fetchCarriers();
    }, []);

    const fetchCarriers = async () => {
        try {
            const { data, error } = await supabase
                .from("carrier_settings")
                .select("*")
                .order("carrier");

            if (error) throw error;
            setCarriers((data as unknown as CarrierSettings[]) || []);
        } catch (error: any) {
            console.error("Error fetching carriers:", error);
            toast.error("Failed to load carrier settings");
        } finally {
            setLoading(false);
        }
    };

    const updateCarrier = async (carrier: string, updates: Partial<CarrierSettings>): Promise<boolean> => {
        setSaving(true);
        try {
            const payload: Record<string, any> = {
                ...updates,
                updated_at: new Date().toISOString(),
            };

            // Trim credential fields and strip trailing slash from api_url
            if (typeof payload.client_id === "string") payload.client_id = payload.client_id.trim();
            if (typeof payload.client_secret === "string") payload.client_secret = payload.client_secret.trim();
            if (typeof payload.tracking_client_id === "string") payload.tracking_client_id = payload.tracking_client_id.trim();
            if (typeof payload.tracking_client_secret === "string") payload.tracking_client_secret = payload.tracking_client_secret.trim();
            if (typeof payload.account_number === "string") payload.account_number = payload.account_number.trim();
            if (typeof payload.api_key === "string") payload.api_key = payload.api_key.trim();
            if (typeof payload.api_url === "string") payload.api_url = payload.api_url.trim().replace(/\/+$/, "");

            // Normalize shipper_address keys so all shipping dialogs & edge functions read the exact same address
            if (payload.shipper_address) {
                const addr = payload.shipper_address;
                const cleanState = String(addr.state || addr.state_code || "").trim().toUpperCase().slice(0, 2);
                const cleanZip = String(addr.zip || addr.postal_code || "").trim();
                const cleanCountry = String(addr.country || addr.country_code || "US").trim().toUpperCase() || "US";
                payload.shipper_address = {
                    line1: String(addr.line1 || "").trim(),
                    line2: String(addr.line2 || "").trim(),
                    city: String(addr.city || "").trim(),
                    state: cleanState,
                    state_code: cleanState,
                    zip: cleanZip,
                    postal_code: cleanZip,
                    country: cleanCountry,
                    country_code: cleanCountry,
                };
            }

            const { data, error } = await supabase
                .from("carrier_settings")
                .update(payload)
                .eq("carrier", carrier)
                .select();

            if (error) throw error;
            if (!data || data.length === 0) {
                throw new Error("Could not save changes to database. Please verify your admin permissions.");
            }

            setCarriers(prev =>
                prev.map(c => (c.carrier === carrier ? (data[0] as unknown as CarrierSettings) : c))
            );
            toast.success(`${carrier} settings updated successfully`);
            await fetchCarriers();
            return true;
        } catch (error: any) {
            console.error("Error updating carrier:", error);
            toast.error(error?.message || "Failed to update carrier settings");
            return false;
        } finally {
            setSaving(false);
        }
    };

    const toggleCarrierActive = async (carrier: string, isActive: boolean) => {
        await updateCarrier(carrier, { is_active: isActive });
    };

    const toggleProduction = async (carrier: string, isProduction: boolean, nextApiUrl?: string) => {
        await updateCarrier(carrier, {
            is_production: isProduction,
            ...(nextApiUrl ? { api_url: nextApiUrl } : {}),
        });
    };

    const handleSaveCarrier = async (formData: any): Promise<boolean> => {
        const { id, created_at, updated_at, carrier: carrierName, ...updates } = formData;
        return await updateCarrier(carrierName, updates);
    };

    const initializeShippo = async () => {
        setSaving(true);
        try {
            const { error } = await supabase
                .from("carrier_settings")
                .insert({
                    carrier: "SHIPPO",
                    is_active: true,
                    api_url: "https://api.goshippo.com/",
                    config: { label_file_type: "PDF" }
                });

            if (error) throw error;

            toast.success("Shippo carrier initialized successfully");
            fetchCarriers();
            setSelectedCarrier("SHIPPO");
        } catch (error: any) {
            console.error("Error initializing Shippo:", error);
            toast.error("Failed to initialize Shippo");
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center h-96">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div>
                <h1 className="text-3xl font-bold tracking-tight">Shipping Settings</h1>
                <p className="text-muted-foreground">
                    Configure shipping carriers and API credentials
                </p>
            </div>

            <Tabs value={selectedCarrier} onValueChange={setSelectedCarrier}>
                <TabsList className="w-full flex justify-start overflow-x-auto h-auto p-1 gap-1 bg-muted/50">
                    {carriers.map((carrier) => (
                        <TabsTrigger 
                            key={carrier.carrier} 
                            value={carrier.carrier} 
                            className="relative px-6 py-2 flex-shrink-0"
                        >
                            {carrier.carrier}
                            {carrier.is_active && (
                                <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.6)]" />
                            )}
                        </TabsTrigger>
                    ))}

                    {!carriers.some(c => c.carrier === "SHIPPO") && (
                        <TabsTrigger value="SHIPPO" className="relative opacity-60 px-6 py-2 flex-shrink-0">
                            SHIPPO (unlinked)
                        </TabsTrigger>
                    )}

                    <TabsTrigger value="DIAGNOSTICS" className="relative px-6 py-2 flex-shrink-0 border-l ml-1">
                        <AlertCircle className="h-4 w-4 mr-2 text-primary" />
                        Diagnostics
                    </TabsTrigger>
                </TabsList>

                {carriers.map((carrier) => (
                    <TabsContent key={carrier.carrier} value={carrier.carrier}>
                        <CarrierForm
                            carrier={carrier}
                            saving={saving}
                            onSave={handleSaveCarrier}
                            onToggleActive={toggleCarrierActive}
                            onToggleProduction={toggleProduction}
                        />
                    </TabsContent>
                ))}

                {!carriers.some(c => c.carrier === "SHIPPO") && (
                    <TabsContent value="SHIPPO">
                        <div className="flex flex-col items-center justify-center py-20 border-2 border-dashed rounded-xl bg-muted/30">
                            <Package className="h-12 w-12 text-muted-foreground mb-4 opacity-50" />
                            <h3 className="text-lg font-semibold mb-2">Shippo Not Initialized</h3>
                            <p className="text-muted-foreground mb-6 text-center max-w-md">
                                The Shippo integration is ready in the code, but the database configurations haven't been created yet.
                            </p>
                            <Button onClick={initializeShippo} disabled={saving}>
                                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                Initialize Shippo Integration
                            </Button>
                        </div>
                    </TabsContent>
                )}

                <TabsContent value="DIAGNOSTICS">
                    <ShippingDiagnostics carriers={carriers} onRefresh={fetchCarriers} />
                </TabsContent>
            </Tabs>
        </div>
    );
};

const ShippingDiagnostics = ({ carriers, onRefresh }: { carriers: CarrierSettings[], onRefresh: () => void }) => {
    const [testResults, setTestResults] = useState<any>(null);
    const [testing, setTesting] = useState(false);

    const runTest = async () => {
        setTesting(true);
        setTestResults(null);
        try {
            const { data, error } = await supabase.functions.invoke('calculate-shipping', {
                body: {
                    weight: 1.5,
                    address: {
                        line1: "300 Main St",
                        city: "San Francisco",
                        state: "CA",
                        postal_code: "94105",
                        country: "US"
                    }
                }
            });

            if (error) {
                // Try to parse the error message if it's a stringified JSON
                let detailedError = error.message;
                try {
                    // Supabase FunctionsHttpError often contains the body in a specific way
                    // but we'll try a generic approach first
                    if (error.context && typeof error.context.json === 'function') {
                        const body = await error.context.json();
                        detailedError = body.error || JSON.stringify(body);
                    }
                } catch (e) {
                    console.error("Could not parse error body", e);
                }
                throw new Error(detailedError);
            }
            setTestResults({ success: true, data });
        } catch (error: any) {
            console.error("Test failed:", error);
            setTestResults({ success: false, error: error.message || error });
        } finally {
            setTesting(false);
        }
    };

    return (
        <div className="space-y-6">
            <Card>
                <CardHeader>
                    <CardTitle>Database State</CardTitle>
                    <CardDescription>
                        Internal representation of your carrier settings in Supabase
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <div className="space-y-4">
                        {carriers.map(c => (
                            <div key={c.carrier} className="flex items-center justify-between p-3 border rounded-lg bg-muted/30">
                                <div>
                                    <h4 className="font-semibold">{c.carrier}</h4>
                                    <div className="flex flex-wrap gap-2 mt-1">
                                        <Badge variant={c.is_active ? "default" : "secondary"}>
                                            {c.is_active ? "Active" : "Inactive"}
                                        </Badge>
                                        <Badge variant={c.is_production ? "destructive" : "outline"}>
                                            {c.is_production ? "Production" : "Sandbox"}
                                        </Badge>
                                        {c.carrier === "SHIPPO" ? (
                                            <Badge variant={c.api_key ? "outline" : "destructive"}>
                                                {c.api_key ? `Token Present (${c.api_key.substring(0, 8)}...)` : "Token Missing"}
                                            </Badge>
                                        ) : (
                                            <Badge variant={c.client_id && c.client_secret ? "outline" : "destructive"}>
                                                {c.client_id && c.client_secret
                                                    ? `OAuth Ready (${c.client_id.substring(0, 8)}...)`
                                                    : "Credentials Missing"}
                                            </Badge>
                                        )}
                                        {c.account_number && (
                                            <Badge variant="outline">Acct: ...{c.account_number.slice(-4)}</Badge>
                                        )}
                                        {c.api_url && (
                                            <Badge variant="outline">{c.api_url}</Badge>
                                        )}
                                    </div>
                                </div>
                                <Button variant="ghost" size="sm" onClick={onRefresh}>
                                    Check DB
                                </Button>
                            </div>
                        ))}
                    </div>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>Endpoint Connectivity Test</CardTitle>
                    <CardDescription>
                        Directly invokes the 'calculate-shipping' Edge Function to test your credentials.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <Button 
                        onClick={runTest} 
                        disabled={testing}
                        className="w-full"
                    >
                        {testing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Package className="h-4 w-4 mr-2" />}
                        Run Rate Calculation Test
                    </Button>

                    {testResults && (
                        <div className={`p-4 rounded-lg border ${testResults.success ? 'bg-green-500/10 border-green-500/20' : 'bg-red-500/10 border-red-500/20'}`}>
                            <div className="flex items-center gap-2 mb-2">
                                <span className="font-bold">{testResults.success ? 'SUCCESS' : 'FAILURE'}</span>
                            </div>
                            <pre className="text-xs overflow-auto max-h-64 p-2 bg-black/20 rounded">
                                {JSON.stringify(testResults.data || testResults.error, null, 2)}
                            </pre>
                            {testResults.error && (
                                <p className="mt-2 text-sm text-red-500">
                                    Hint: If you see "Carrier errors: SHIPPO: [Error]", ensure your token is Live/Test matched to your sandbox settings.
                                </p>
                            )}
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    );
};

export default ShippingSettings;
