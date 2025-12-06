-- Migration: Update subscription tiers and statuses
-- Changes:
-- 1. subscription_tier: 'free_trial' -> 'free'
-- 2. Add 'inactive' to subscription_status
-- 3. Change default status from 'trial' to 'inactive'

-- Step 1: Drop existing constraints
ALTER TABLE public.user_subscriptions 
DROP CONSTRAINT IF EXISTS user_subscriptions_subscription_tier_check;

ALTER TABLE public.user_subscriptions 
DROP CONSTRAINT IF EXISTS user_subscriptions_subscription_status_check;

-- Step 2: Update existing data
-- Update 'free_trial' tier to 'free'
UPDATE public.user_subscriptions 
SET subscription_tier = 'free' 
WHERE subscription_tier = 'free_trial';

-- Step 3: Add new constraints with updated values
ALTER TABLE public.user_subscriptions 
ADD CONSTRAINT user_subscriptions_subscription_tier_check 
CHECK (subscription_tier IN ('free', 'pro', 'pro_plus'));

ALTER TABLE public.user_subscriptions 
ADD CONSTRAINT user_subscriptions_subscription_status_check 
CHECK (subscription_status IN ('active', 'cancelled', 'trial', 'ending', 'inactive'));

-- Step 4: Update default value for subscription_status
ALTER TABLE public.user_subscriptions 
ALTER COLUMN subscription_status SET DEFAULT 'inactive';
