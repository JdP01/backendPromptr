import { supabaseAdmin } from '../supabase/supabaseAdmin.js';

export interface UserProfile {
  user_id: string;
  display_name: string | null;
  role: 'user' | 'admin' | 'superadmin' | 'moderator';
  subscription_tier: 'free_trial' | 'pro' | 'pro_plus' | null;
  subscription_status: 'active' | 'cancelled' | 'trial' | 'ending' | 'inactive' | 'trial_ending' | null;
  created_at: string;
}

/**
 * Get user profile by user ID including subscription data
 */
export async function getUserProfile(userId: string): Promise<UserProfile | null> {
  // Fetch profile
  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('user_id', userId)
    .single();

  if (profileError) {
    console.error('Error fetching user profile:', profileError);
    return null;
  }

  // Fetch subscription data
  const { data: subscription, error: subscriptionError } = await supabaseAdmin
    .from('user_subscriptions')
    .select('subscription_tier, subscription_status')
    .eq('user_id', userId)
    .single();

  if (subscriptionError) {
    console.log('No subscription found for user, defaulting to trial:', subscriptionError.message);
    // User might not have a subscription record yet, return profile with null subscription
    return {
      ...profile,
      subscription_tier: null,
      subscription_status: null
    };
  }

  // Combine profile and subscription data
  return {
    ...profile,
    subscription_tier: subscription.subscription_tier,
    subscription_status: subscription.subscription_status
  };
}

/**
 * Check if user has admin or superadmin role
 */
export async function isAdmin(userId: string): Promise<boolean> {
  const profile = await getUserProfile(userId);
  return profile?.role === 'admin' || profile?.role === 'superadmin';
}

/**
 * Check if user has superadmin role
 */
export async function isSuperAdmin(userId: string): Promise<boolean> {
  const profile = await getUserProfile(userId);
  return profile?.role === 'superadmin';
}
