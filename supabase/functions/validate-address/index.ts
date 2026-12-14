import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { FedExCarrier } from '../_shared/carriers/fedex.ts'
import { ShippoCarrier } from '../_shared/carriers/shippo.ts'

export const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
    // Handle CORS preflight requests
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders })
    }

    try {
        const { address } = await req.json()

        if (!address) {
            throw new Error('Address is required');
        }

        // Initialize Supabase Client
        const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
        const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
        const supabase = createClient(supabaseUrl, supabaseServiceKey);

        // Fetch ACTIVE carrier settings
        const { data: carriersData, error: carriersError } = await supabase
            .from('carrier_settings')
            .select('*')
            .eq('is_active', true);

        if (carriersError) throw carriersError;
        
        if (!carriersData || carriersData.length === 0) {
            // No active carriers - return valid: true to bypass blocking checkout
            return new Response(
                JSON.stringify({ valid: true, suggestions: [], note: "No active carriers to validate address." }),
                { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            )
        }

        const fedexSettings = carriersData.find(c => c.carrier === 'FEDEX');
        const shippoSettings = carriersData.find(c => c.carrier === 'SHIPPO');

        let result: any = {
            valid: true,
            validation_value: "valid",
            suggestions: [],
            changed_attributes: [],
            note: "Validation skipped (no supported carrier active)"
        };

        // Prefer FedEx Direct Address Validation when FedEx is active
        if (fedexSettings && fedexSettings.client_id && fedexSettings.client_secret) {
            try {
                const fedex = new FedExCarrier(fedexSettings);
                result = await fedex.validateAddress(address);
            } catch (e: any) {
                console.warn("FedEx validation failed:", e.message);
                result.note = `FedEx validation error: ${e.message}`;
            }
        } else if (shippoSettings && shippoSettings.api_key) {
            try {
                const shippo = new ShippoCarrier(shippoSettings);
                result = await shippo.validateAddress(address);
            } catch (e: any) {
                console.warn("Shippo validation failed:", e.message);
                result.note = `Shippo validation error: ${e.message}`;
            }
        }

        return new Response(
            JSON.stringify(result),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )

    } catch (error: any) {
        console.error("DEBUG: Address validation failed:", error.stack || error.message || error);
        return new Response(
            JSON.stringify({ 
                error: error.message,
                details: error.stack,
                hint: "Ensure SUPABASE_SERVICE_ROLE_KEY is set in your Edge Function secrets." 
            }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
    }
})
