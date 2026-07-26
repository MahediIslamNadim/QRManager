-- FIX HIGH-5: Add RLS policy to prevent non-owners from cancelling subscriptions
-- Only the restaurant owner (owner_id) or super_admin can update subscription_status

-- First ensure RLS is enabled on restaurants table
ALTER TABLE restaurants ENABLE ROW LEVEL SECURITY;

-- Drop existing conflicting policies if any
DROP POLICY IF EXISTS "Owner can update subscription" ON restaurants;
DROP POLICY IF EXISTS "Super admin can update any subscription" ON restaurants;

-- Policy: Restaurant owner can update their own restaurant's subscription fields
CREATE POLICY "Owner can update subscription" ON restaurants
  FOR UPDATE
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

-- Policy: Super admin can update any restaurant's subscription
CREATE POLICY "Super admin can update any subscription" ON restaurants
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
        AND role = 'super_admin'
    )
  );

-- Also add RLS on subscriptions table
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner can update own subscriptions" ON subscriptions;
DROP POLICY IF EXISTS "Super admin can update any subscription" ON subscriptions;

CREATE POLICY "Owner can update own subscriptions" ON subscriptions
  FOR UPDATE
  USING (
    restaurant_id IN (
      SELECT id FROM restaurants WHERE owner_id = auth.uid()
    )
  );

CREATE POLICY "Super admin can update any subscription" ON subscriptions
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
        AND role = 'super_admin'
    )
  );
