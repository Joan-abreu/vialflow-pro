-- Migration: Harden RLS policies across orders, order_items, pending_card_vault, and catalog admin tables
-- Prevents unauthenticated/bot REST API order injection, self-approval of orders, and empty order creation

-- ============================================================================
-- 1. ORDERS TABLE RLS HARDENING
-- ============================================================================
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

-- Drop any legacy permissive policies
DROP POLICY IF EXISTS "Allow anonymous insert access" ON public.orders;
DROP POLICY IF EXISTS "Allow anonymous select access" ON public.orders;
DROP POLICY IF EXISTS "Public can view orders" ON public.orders;
DROP POLICY IF EXISTS "Enable read access for authenticated users" ON public.orders;
DROP POLICY IF EXISTS "Enable insert for authenticated users" ON public.orders;
DROP POLICY IF EXISTS "Enable update for authenticated users" ON public.orders;
DROP POLICY IF EXISTS "Authenticated users can insert valid orders" ON public.orders;
DROP POLICY IF EXISTS "Users can view own orders" ON public.orders;
DROP POLICY IF EXISTS "Admins and staff can update orders" ON public.orders;
DROP POLICY IF EXISTS "Admins and staff can delete orders" ON public.orders;

-- SELECT: Users can only view their own orders; Admins/Managers/Staff can view all orders
CREATE POLICY "Users can view own orders"
ON public.orders
FOR SELECT
TO authenticated
USING (
    auth.uid() = user_id
    OR EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
);

-- INSERT: Authenticated users can only create orders for themselves with valid email and pending_payment status
-- (Admins/Managers/Staff can also create manual orders in processing/in_production/ready_to_ship states)
CREATE POLICY "Authenticated users can insert valid orders"
ON public.orders
FOR INSERT
TO authenticated
WITH CHECK (
    customer_email IS NOT NULL
    AND customer_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    AND (
        (
            auth.uid() = user_id
            AND status = 'pending_payment'
            AND total_amount >= 0
        )
        OR EXISTS (
            SELECT 1 FROM public.user_roles
            WHERE user_roles.user_id = auth.uid()
            AND user_roles.role IN ('admin', 'manager', 'staff')
        )
    )
);

-- UPDATE: Customers can only update their own pending_payment order (e.g. uploading P2P proof) without changing status to paid/processing;
-- Admins/Managers/Staff can update any order (Edge Functions use service_role which bypasses RLS)
CREATE POLICY "Admins and staff can update orders"
ON public.orders
FOR UPDATE
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
    OR (
        auth.uid() = user_id
        AND status = 'pending_payment'
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
    OR (
        auth.uid() = user_id
        AND status = 'pending_payment'
    )
);

-- DELETE: Only Admins/Managers/Staff can delete orders
CREATE POLICY "Admins and staff can delete orders"
ON public.orders
FOR DELETE
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
);

-- ============================================================================
-- 2. ORDER_ITEMS TABLE RLS HARDENING
-- ============================================================================
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow anonymous insert access" ON public.order_items;
DROP POLICY IF EXISTS "Allow anonymous select access" ON public.order_items;
DROP POLICY IF EXISTS "Public can view order items" ON public.order_items;
DROP POLICY IF EXISTS "Enable read access for authenticated users" ON public.order_items;
DROP POLICY IF EXISTS "Enable insert for authenticated users" ON public.order_items;
DROP POLICY IF EXISTS "Users can view own order items" ON public.order_items;
DROP POLICY IF EXISTS "Authenticated users can insert own order items" ON public.order_items;
DROP POLICY IF EXISTS "Admins and staff can modify order items" ON public.order_items;

CREATE POLICY "Users can view own order items"
ON public.order_items
FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.orders
        WHERE orders.id = order_items.order_id
        AND (
            orders.user_id = auth.uid()
            OR EXISTS (
                SELECT 1 FROM public.user_roles
                WHERE user_roles.user_id = auth.uid()
                AND user_roles.role IN ('admin', 'manager', 'staff')
            )
        )
    )
);

CREATE POLICY "Authenticated users can insert own order items"
ON public.order_items
FOR INSERT
TO authenticated
WITH CHECK (
    quantity > 0
    AND EXISTS (
        SELECT 1 FROM public.orders
        WHERE orders.id = order_items.order_id
        AND (
            (orders.user_id = auth.uid() AND orders.status = 'pending_payment')
            OR EXISTS (
                SELECT 1 FROM public.user_roles
                WHERE user_roles.user_id = auth.uid()
                AND user_roles.role IN ('admin', 'manager', 'staff')
            )
        )
    )
);

CREATE POLICY "Admins and staff can modify order items"
ON public.order_items
FOR ALL
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
);

-- ============================================================================
-- 3. PENDING_CARD_VAULT & P2P_VERIFICATION_LOG RLS HARDENING
-- ============================================================================
DROP POLICY IF EXISTS "Admins can insert pending card vault" ON public.pending_card_vault;
CREATE POLICY "Admins can insert pending card vault"
ON public.pending_card_vault
FOR INSERT
TO authenticated
WITH CHECK (
    EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
);

DROP POLICY IF EXISTS "System and users can insert p2p logs" ON public.p2p_verification_log;
CREATE POLICY "System and users can insert p2p logs"
ON public.p2p_verification_log
FOR INSERT
TO authenticated
WITH CHECK (
    EXISTS (
        SELECT 1 FROM public.orders
        WHERE orders.id = p2p_verification_log.order_id
        AND (
            orders.user_id = auth.uid()
            OR EXISTS (
                SELECT 1 FROM public.user_roles
                WHERE user_roles.user_id = auth.uid()
                AND user_roles.role IN ('admin', 'manager', 'staff')
            )
        )
    )
);

-- ============================================================================
-- 4. CATALOG & MANUFACTURING CONFIGURATION WRITE PROTECTION
-- ============================================================================
DROP POLICY IF EXISTS "Allow write access for authenticated users" ON public.product_categories;
DROP POLICY IF EXISTS "Allow update access for authenticated users" ON public.product_categories;
DROP POLICY IF EXISTS "Allow delete access for authenticated users" ON public.product_categories;
DROP POLICY IF EXISTS "Admins can manage product categories" ON public.product_categories;

CREATE POLICY "Admins can manage product categories"
ON public.product_categories
FOR ALL
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
);

DROP POLICY IF EXISTS "Product variants can be created by authenticated users" ON public.product_variants;
DROP POLICY IF EXISTS "Product variants can be updated by authenticated users" ON public.product_variants;
DROP POLICY IF EXISTS "Product variants can be deleted by authenticated users" ON public.product_variants;
DROP POLICY IF EXISTS "Admins can manage product variants" ON public.product_variants;

CREATE POLICY "Admins can manage product variants"
ON public.product_variants
FOR ALL
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
);

DROP POLICY IF EXISTS "Allow authenticated users to insert configurations" ON public.production_configurations;
DROP POLICY IF EXISTS "Allow authenticated users to update configurations" ON public.production_configurations;
DROP POLICY IF EXISTS "Allow authenticated users to delete configurations" ON public.production_configurations;
DROP POLICY IF EXISTS "Admins can manage production configurations" ON public.production_configurations;

CREATE POLICY "Admins can manage production configurations"
ON public.production_configurations
FOR ALL
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1 FROM public.user_roles
        WHERE user_roles.user_id = auth.uid()
        AND user_roles.role IN ('admin', 'manager', 'staff')
    )
);
