-- Migration: Update shipper address to new office location and harden carrier_settings RLS WITH CHECK

-- 1. Ensure carrier_settings RLS allows admin and manager roles to read/update with explicit WITH CHECK
DROP POLICY IF EXISTS "Only admins can manage carrier settings" ON public.carrier_settings;
CREATE POLICY "Only admins can manage carrier settings"
    ON public.carrier_settings
    FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.user_roles
            WHERE user_roles.user_id = auth.uid()
            AND user_roles.role IN ('admin', 'manager')
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.user_roles
            WHERE user_roles.user_id = auth.uid()
            AND user_roles.role IN ('admin', 'manager')
        )
    );

-- 2. Update shipper_address across all carriers to the new office location
UPDATE public.carrier_settings
SET
    shipper_name = COALESCE(NULLIF(shipper_name, ''), 'Liv Well Research Labs'),
    shipper_address = jsonb_build_object(
        'line1', '1348 SW 8th St',
        'line2', '',
        'city', 'Pompano Beach',
        'state', 'FL',
        'state_code', 'FL',
        'zip', '33069',
        'postal_code', '33069',
        'country', 'US',
        'country_code', 'US'
    ),
    updated_at = now();
