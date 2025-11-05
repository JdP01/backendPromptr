import { supabaseAdmin } from '../supabase/supabaseAdmin.js';

export interface UserProfile {
  user_id: string;
  display_name: string | null;
  role: 'user' | 'admin' | 'superadmin' | 'moderator';
  subscription_tier: 'free trial' | 'pro' | 'pro_plus';
  subscription_status: boolean;
  created_at: string;
}

/**
 * Get user profile by user ID
 */
export async function getUserProfile(userId: string): Promise<UserProfile | null> {
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('user_id', userId)
    .single();

  if (error) {
    console.error('Error fetching user profile:', error);
    return null;
  }

  return data;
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
