-- Migration: Add 'trial_ending' status for cancelled free trials
-- This allows us to distinguish between:
-- - 'ending': Paid subscription that was cancelled (still active until period ends)
-- - 'trial_ending': Free trial that was cancelled (still active until trial ends)

-- Drop existing constraint
ALTER TABLE public.user_subscriptions 
DROP CONSTRAINT IF EXISTS user_subscriptions_subscription_status_check;

-- Add new constraint with trial_ending status
ALTER TABLE public.user_subscriptions 
ADD CONSTRAINT user_subscriptions_subscription_status_check 
CHECK (subscription_status IN ('active', 'cancelled', 'trial', 'ending', 'inactive', 'trial_ending'));
