/**
 * Script to link existing Stripe customers to user profiles
 * 
 * This script helps you connect existing Stripe customer IDs to your user database.
 * Run this after applying the database migration to backfill existing customer relationships.
 */

import Stripe from 'stripe';
import { config } from '../config.js';
import { supabaseAdmin } from '../services/supabase/supabaseAdmin.js';
import { logger } from '../utils/logger.js';

const stripe = new Stripe(config.stripeSecretKey, {
  apiVersion: '2025-10-29.clover',
});

interface UserProfile {
  user_id: string;
  stripe_customer_id: string | null;
}

interface StripeCustomerWithSub {
  customerId: string;
  email: string;
  subscription?: Stripe.Subscription;
}

/**
 * Fetch all Stripe customers with active subscriptions
 */
async function fetchStripeCustomersWithSubscriptions(): Promise<StripeCustomerWithSub[]> {
  const customersWithSubs: StripeCustomerWithSub[] = [];
  
  logger.info('Fetching Stripe customers...');
  
  // Fetch all active subscriptions
  const subscriptions = await stripe.subscriptions.list({
    limit: 100,
    status: 'all',
    expand: ['data.customer'],
  });

  for (const subscription of subscriptions.data) {
    const customer = subscription.customer as Stripe.Customer;
    
    if (customer && customer.email) {
      customersWithSubs.push({
        customerId: customer.id,
        email: customer.email,
        subscription,
      });
    }
  }

  logger.info(`Found ${customersWithSubs.length} Stripe customers with subscriptions`);
  return customersWithSubs;
}

/**
 * Link Stripe customers to user profiles by email
 */
async function linkCustomersToProfiles(customers: StripeCustomerWithSub[]): Promise<void> {
  let linked = 0;
  let notFound = 0;
  let alreadyLinked = 0;
  let subscriptionsUpdated = 0;

  for (const customer of customers) {
    try {
      // Find user by email in auth.users
      const { data: authUser, error: authError } = await supabaseAdmin.auth.admin.listUsers();
      
      if (authError) {
        logger.error('Error fetching auth users', { error: authError });
        continue;
      }

      const user = authUser.users.find(u => u.email === customer.email);
      
      if (!user) {
        logger.warn(`No user found for email: ${customer.email}`);
        notFound++;
        continue;
      }

      // Check if already linked
      const { data: profile, error: profileError } = await supabaseAdmin
        .from('profiles')
        .select('stripe_customer_id')
        .eq('user_id', user.id)
        .single();

      if (profileError && profileError.code !== 'PGRST116') {
        logger.error('Error checking profile', { error: profileError, userId: user.id });
        continue;
      }

      if (profile?.stripe_customer_id) {
        logger.info(`User ${user.id} already linked to customer ${profile.stripe_customer_id}`);
        alreadyLinked++;
        continue;
      }

      // Link customer to profile
      const { error: updateError } = await supabaseAdmin
        .from('profiles')
        .update({ stripe_customer_id: customer.customerId })
        .eq('user_id', user.id);

      if (updateError) {
        logger.error('Error linking customer to profile', { 
          error: updateError, 
          userId: user.id, 
          customerId: customer.customerId 
        });
        continue;
      }

      logger.info(`Linked user ${user.id} to Stripe customer ${customer.customerId}`);
      linked++;

      // Update subscription information if available
      if (customer.subscription) {
        const sub = customer.subscription;
        const priceId = sub.items.data[0]?.price.id;
        const currentPeriodEnd = (sub as any).current_period_end;

        // Map Stripe status to our subscription status
        let subscriptionStatus: 'active' | 'cancelled' | 'trial' = 'trial';
        if (sub.status === 'active' || sub.status === 'trialing') {
          subscriptionStatus = 'active';
        } else if (sub.status === 'canceled' || sub.status === 'unpaid' || sub.status === 'past_due') {
          subscriptionStatus = 'cancelled';
        }

        // Determine subscription tier
        let subscriptionTier: 'free_trial' | 'pro' | 'pro_plus' | null = null;
        if (priceId) {
          const price = await stripe.prices.retrieve(priceId, { expand: ['product'] });
          const productName = (price.product as Stripe.Product)?.name?.toLowerCase() || '';
          
          if (productName.includes('pro_plus') || productName.includes('plus')) {
            subscriptionTier = 'pro_plus';
          } else if (productName.includes('pro')) {
            subscriptionTier = 'pro';
          }
        }

        const updateData: any = {
          user_id: user.id,
          stripe_subscription_id: sub.id,
          subscription_status: subscriptionStatus,
        };

        if (priceId) {
          updateData.stripe_price_id = priceId;
        }

        if (subscriptionTier) {
          updateData.subscription_tier = subscriptionTier;
        }

        if (currentPeriodEnd) {
          updateData.current_period_end = new Date(currentPeriodEnd * 1000).toISOString();
        }

        const { error: subError } = await supabaseAdmin
          .from('user_subscriptions')
          .upsert(updateData, { onConflict: 'user_id' });

        if (subError) {
          logger.error('Error updating subscription', { 
            error: subError, 
            userId: user.id, 
            subscriptionId: sub.id 
          });
        } else {
          logger.info(`Updated subscription for user ${user.id}`);
          subscriptionsUpdated++;
        }
      }

    } catch (error) {
      logger.error('Error processing customer', { error, email: customer.email });
    }
  }

  logger.info('Linking complete', { 
    linked, 
    alreadyLinked, 
    notFound, 
    subscriptionsUpdated 
  });
}

/**
 * Main execution
 */
async function main() {
  try {
    logger.info('Starting Stripe customer linking process...');
    
    const customers = await fetchStripeCustomersWithSubscriptions();
    
    if (customers.length === 0) {
      logger.info('No customers found to link');
      return;
    }

    await linkCustomersToProfiles(customers);
    
    logger.info('Process completed successfully');
  } catch (error) {
    logger.error('Error in main process', { error });
    process.exit(1);
  }
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}

export { main as linkExistingStripeCustomers };
