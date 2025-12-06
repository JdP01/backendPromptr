-- Migration: Add 'ending' to subscription_status check constraint
-- This allows tracking when a subscription has been cancelled but is still active until the period ends

-- Drop the existing check constraint
ALTER TABLE public.user_subscriptions 
DROP CONSTRAINT IF EXISTS user_subscriptions_subscription_status_check;

-- Add the new check constraint with 'ending' status
ALTER TABLE public.user_subscriptions 
ADD CONSTRAINT user_subscriptions_subscription_status_check 
CHECK (subscription_status IN ('active', 'cancelled', 'trial', 'ending'));

-- Update any existing subscriptions that have cancel_at_period_end set (if applicable)
-- This is a one-time update to catch any existing subscriptions that were marked as cancelled
-- but should be marked as 'ending' instead
-- Note: This would require checking Stripe data, so it's commented out
-- You may want to handle this manually or through a Stripe sync script
