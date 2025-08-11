import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import Stripe from 'https://esm.sh/stripe@14.21.0'

/**
 * Subscription plans configuration
 * PRESERVING ORIGINAL PLAN STRUCTURE
 */
const SUBSCRIPTION_PLANS = {
  pro: {
    name: 'Pro',
    price_id: 'price_pro_monthly', // Replace with actual Stripe price ID
    price: 49,
    features: [
      'Real-time options flow',
      'Advanced pattern detection',
      'Up to 10 watchlists',
      '1,000 API calls/month',
      'Email alerts',
      'Historical analysis (30 days)'
    ]
  },
  premium: {
    name: 'Premium',
    price_id: 'price_premium_monthly', // Replace with actual Stripe price ID
    price: 149,
    features: [
      'All Pro features',
      'Unlimited watchlists',
      '10,000 API calls/month',
      'Custom webhooks',
      'Historical analysis (1 year)',
      'Priority support',
      'Market scanner',
      'Options backtesting'
    ]
  }
}

/**
 * Edge Function Stripe Service
 * PRESERVING ALL ORIGINAL SUBSCRIPTION MANAGEMENT LOGIC
 */
class EdgeStripeService {
  private stripe: Stripe
  
  constructor(private supabase: any, stripeSecretKey: string) {
    this.stripe = new Stripe(stripeSecretKey, {
      apiVersion: '2023-10-16',
    })
  }
  
  /**
   * Create a Stripe customer
   * PRESERVING ORIGINAL CUSTOMER CREATION LOGIC
   */
  async createCustomer(
    userId: string,
    email: string,
    name?: string
  ): Promise<string | null> {
    try {
      const customer = await this.stripe.customers.create({
        email,
        name,
        metadata: {
          supabase_user_id: userId
        }
      })
      
      // Update user profile with Stripe customer ID
      await this.supabase
        .from('profiles')
        .update({ stripe_customer_id: customer.id })
        .eq('id', userId)
      
      return customer.id
    } catch (error) {
      console.error('Error creating Stripe customer:', error)
      return null
    }
  }
  
  /**
   * Handle successful subscription
   * PRESERVING ORIGINAL SUBSCRIPTION SUCCESS LOGIC
   */
  async handleSubscriptionSuccess(
    customerId: string,
    subscriptionId: string,
    priceId: string
  ): Promise<boolean> {
    try {
      // Get subscription details
      const subscription = await this.stripe.subscriptions.retrieve(subscriptionId)
      
      // Determine plan type
      const planType = this.getPlanTypeFromPriceId(priceId)
      if (!planType) {
        console.error('Unknown price ID:', priceId)
        return false
      }
      
      // Update user profile
      const { error } = await this.supabase
        .from('profiles')
        .update({
          subscription_tier: planType,
          subscription_status: 'active',
          subscription_id: subscriptionId,
          current_period_start: new Date(subscription.current_period_start * 1000).toISOString(),
          current_period_end: new Date(subscription.current_period_end * 1000).toISOString()
        })
        .eq('stripe_customer_id', customerId)
      
      if (error) {
        console.error('Error updating subscription status:', error)
        return false
      }
      
      // Grant feature access
      await this.grantFeatureAccess(customerId, planType)
      
      return true
    } catch (error) {
      console.error('Error handling subscription success:', error)
      return false
    }
  }
  
  /**
   * Handle subscription cancellation
   * PRESERVING ORIGINAL CANCELLATION LOGIC
   */
  async handleSubscriptionCancellation(subscriptionId: string): Promise<boolean> {
    try {
      const { error } = await this.supabase
        .from('profiles')
        .update({
          subscription_status: 'cancelled'
        })
        .eq('subscription_id', subscriptionId)
      
      if (error) {
        console.error('Error updating cancellation status:', error)
        return false
      }
      
      // Remove feature access at period end
      await this.scheduleFeatureRevocation(subscriptionId)
      
      return true
    } catch (error) {
      console.error('Error handling subscription cancellation:', error)
      return false
    }
  }
  
  /**
   * Handle failed payment
   * PRESERVING ORIGINAL PAYMENT FAILURE LOGIC
   */
  async handlePaymentFailed(subscriptionId: string): Promise<boolean> {
    try {
      const { error } = await this.supabase
        .from('profiles')
        .update({
          subscription_status: 'past_due'
        })
        .eq('subscription_id', subscriptionId)
      
      if (error) {
        console.error('Error updating payment failed status:', error)
        return false
      }
      
      // TODO: Send notification to user
      
      return true
    } catch (error) {
      console.error('Error handling payment failed:', error)
      return false
    }
  }
  
  /**
   * Process Stripe webhook
   * PRESERVING ORIGINAL WEBHOOK PROCESSING LOGIC
   */
  async processWebhook(
    body: string,
    signature: string,
    webhookSecret: string
  ): Promise<{ success: boolean; message: string }> {
    try {
      const event = this.stripe.webhooks.constructEvent(
        body,
        signature,
        webhookSecret
      )
      
      console.log(`Processing webhook event: ${event.type}`)
      
      switch (event.type) {
        case 'checkout.session.completed':
          const session = event.data.object as Stripe.Checkout.Session
          if (session.mode === 'subscription') {
            await this.handleSubscriptionSuccess(
              session.customer as string,
              session.subscription as string,
              session.line_items?.data[0]?.price?.id || ''
            )
          }
          break
          
        case 'customer.subscription.updated':
          const updatedSub = event.data.object as Stripe.Subscription
          await this.syncSubscriptionStatus(updatedSub)
          break
          
        case 'customer.subscription.deleted':
          const deletedSub = event.data.object as Stripe.Subscription
          await this.handleSubscriptionCancellation(deletedSub.id)
          break
          
        case 'invoice.payment_failed':
          const failedInvoice = event.data.object as Stripe.Invoice
          if (failedInvoice.subscription) {
            await this.handlePaymentFailed(failedInvoice.subscription as string)
          }
          break
          
        case 'invoice.payment_succeeded':
          const successInvoice = event.data.object as Stripe.Invoice
          if (successInvoice.subscription) {
            await this.handlePaymentSuccess(successInvoice.subscription as string)
          }
          break
          
        default:
          console.log(`Unhandled event type: ${event.type}`)
      }
      
      return { success: true, message: 'Webhook processed successfully' }
    } catch (error) {
      console.error('Error processing webhook:', error)
      return { success: false, message: 'Webhook processing failed' }
    }
  }
  
  /**
   * Create a checkout session for subscription
   */
  async createCheckoutSession(
    userId: string,
    planType: 'pro' | 'premium',
    successUrl: string,
    cancelUrl: string
  ): Promise<Stripe.Checkout.Session | null> {
    try {
      // Get or create customer
      let customerId = await this.getCustomerId(userId)
      if (!customerId) {
        const { data: profile } = await this.supabase
          .from('profiles')
          .select('email, full_name')
          .eq('id', userId)
          .single()
        
        if (profile) {
          customerId = await this.createCustomer(userId, profile.email, profile.full_name)
        }
      }
      
      if (!customerId) {
        throw new Error('Could not create or retrieve customer')
      }
      
      const plan = SUBSCRIPTION_PLANS[planType]
      
      const session = await this.stripe.checkout.sessions.create({
        customer: customerId,
        payment_method_types: ['card'],
        line_items: [{
          price: plan.price_id,
          quantity: 1,
        }],
        mode: 'subscription',
        success_url: successUrl,
        cancel_url: cancelUrl,
        metadata: {
          user_id: userId,
          plan_type: planType
        },
        allow_promotion_codes: true,
        subscription_data: {
          metadata: {
            user_id: userId,
            plan_type: planType
          }
        }
      })
      
      return session
    } catch (error) {
      console.error('Error creating checkout session:', error)
      return null
    }
  }
  
  /**
   * Create a billing portal session
   */
  async createPortalSession(
    userId: string,
    returnUrl: string
  ): Promise<Stripe.BillingPortal.Session | null> {
    try {
      const customerId = await this.getCustomerId(userId)
      if (!customerId) {
        throw new Error('Customer not found')
      }
      
      const session = await this.stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: returnUrl,
      })
      
      return session
    } catch (error) {
      console.error('Error creating portal session:', error)
      return null
    }
  }
  
  /**
   * Get user's subscription status
   */
  async getSubscriptionStatus(userId: string): Promise<any> {
    try {
      const { data, error } = await this.supabase
        .from('profiles')
        .select(`
          subscription_tier,
          subscription_status,
          current_period_start,
          current_period_end,
          stripe_customer_id
        `)
        .eq('id', userId)
        .single()
      
      if (error || !data) {
        return {
          tier: 'free',
          status: 'inactive',
          period_start: null,
          period_end: null
        }
      }
      
      return {
        tier: data.subscription_tier,
        status: data.subscription_status,
        period_start: data.current_period_start,
        period_end: data.current_period_end
      }
    } catch (error) {
      console.error('Error getting subscription status:', error)
      return {
        tier: 'free',
        status: 'inactive',
        period_start: null,
        period_end: null
      }
    }
  }
  
  // Private helper methods
  
  private async getCustomerId(userId: string): Promise<string | null> {
    try {
      const { data } = await this.supabase
        .from('profiles')
        .select('stripe_customer_id')
        .eq('id', userId)
        .single()
      
      return data?.stripe_customer_id || null
    } catch (error) {
      console.error('Error getting customer ID:', error)
      return null
    }
  }
  
  private getPlanTypeFromPriceId(priceId: string): 'pro' | 'premium' | null {
    if (priceId === SUBSCRIPTION_PLANS.pro.price_id) return 'pro'
    if (priceId === SUBSCRIPTION_PLANS.premium.price_id) return 'premium'
    return null
  }
  
  private async grantFeatureAccess(customerId: string, planType: 'pro' | 'premium'): Promise<void> {
    try {
      // Get user ID from customer ID
      const { data: profile } = await this.supabase
        .from('profiles')
        .select('id')
        .eq('stripe_customer_id', customerId)
        .single()
      
      if (!profile) return
      
      const features = planType === 'premium' 
        ? ['real_time_flow', 'advanced_patterns', 'historical_analysis', 'api_access', 'custom_alerts', 'market_scanner']
        : ['real_time_flow', 'advanced_patterns', 'api_access', 'custom_alerts']
      
      const limits = planType === 'premium'
        ? { api_access: 10000, custom_alerts: null }
        : { api_access: 1000, custom_alerts: 25 }
      
      for (const feature of features) {
        await this.supabase
          .from('feature_access')
          .upsert({
            user_id: profile.id,
            feature_name: feature,
            access_granted: true,
            usage_count: 0,
            usage_limit: limits[feature as keyof typeof limits] || null,
            reset_date: this.getNextMonthDate()
          }, {
            onConflict: 'user_id,feature_name'
          })
      }
    } catch (error) {
      console.error('Error granting feature access:', error)
    }
  }
  
  private async scheduleFeatureRevocation(subscriptionId: string): Promise<void> {
    // In a real app, you'd use a job queue or scheduled function
    // For now, we'll just log it
    console.log(`Schedule feature revocation for subscription: ${subscriptionId}`)
  }
  
  private async syncSubscriptionStatus(subscription: Stripe.Subscription): Promise<void> {
    try {
      const { error } = await this.supabase
        .from('profiles')
        .update({
          subscription_status: subscription.status as any,
          current_period_start: new Date(subscription.current_period_start * 1000).toISOString(),
          current_period_end: new Date(subscription.current_period_end * 1000).toISOString()
        })
        .eq('subscription_id', subscription.id)
      
      if (error) {
        console.error('Error syncing subscription status:', error)
      }
    } catch (error) {
      console.error('Error syncing subscription:', error)
    }
  }
  
  private async handlePaymentSuccess(subscriptionId: string): Promise<void> {
    try {
      const { error } = await this.supabase
        .from('profiles')
        .update({
          subscription_status: 'active'
        })
        .eq('subscription_id', subscriptionId)
      
      if (error) {
        console.error('Error updating payment success:', error)
      }
    } catch (error) {
      console.error('Error handling payment success:', error)
    }
  }
  
  private getNextMonthDate(): string {
    const date = new Date()
    date.setMonth(date.getMonth() + 1)
    date.setDate(1)
    return date.toISOString().split('T')[0]
  }
}

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, stripe-signature',
        'Access-Control-Allow-Methods': 'POST, GET, OPTIONS, PUT, DELETE',
      },
    })
  }

  try {
    // Initialize Supabase client
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const stripeSecretKey = Deno.env.get('STRIPE_SECRET_KEY')!
    const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET')!
    
    if (!stripeSecretKey || !webhookSecret) {
      throw new Error('Missing Stripe configuration')
    }

    const supabase = createClient(supabaseUrl, supabaseServiceRoleKey)
    const stripeService = new EdgeStripeService(supabase, stripeSecretKey)

    const url = new URL(req.url)
    const action = url.searchParams.get('action') || 'webhook'

    if (action === 'webhook') {
      // Handle Stripe webhook
      const signature = req.headers.get('stripe-signature')
      if (!signature) {
        return new Response(
          JSON.stringify({ error: 'Missing stripe-signature header' }),
          {
            status: 400,
            headers: { 
              'Content-Type': 'application/json',
              'Access-Control-Allow-Origin': '*'
            },
          },
        )
      }

      const body = await req.text()
      const result = await stripeService.processWebhook(body, signature, webhookSecret)

      return new Response(JSON.stringify(result), {
        status: result.success ? 200 : 400,
        headers: { 
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
      })
    } 
    
    else if (action === 'create-checkout') {
      // Create checkout session
      const body = await req.json()
      const { userId, planType, successUrl, cancelUrl } = body

      if (!userId || !planType || !successUrl || !cancelUrl) {
        return new Response(
          JSON.stringify({ error: 'Missing required parameters' }),
          {
            status: 400,
            headers: { 
              'Content-Type': 'application/json',
              'Access-Control-Allow-Origin': '*'
            },
          },
        )
      }

      const session = await stripeService.createCheckoutSession(
        userId,
        planType,
        successUrl,
        cancelUrl
      )

      if (!session) {
        return new Response(
          JSON.stringify({ error: 'Failed to create checkout session' }),
          {
            status: 500,
            headers: { 
              'Content-Type': 'application/json',
              'Access-Control-Allow-Origin': '*'
            },
          },
        )
      }

      return new Response(JSON.stringify({ url: session.url }), {
        headers: { 
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
      })
    }
    
    else if (action === 'create-portal') {
      // Create billing portal session
      const body = await req.json()
      const { userId, returnUrl } = body

      if (!userId || !returnUrl) {
        return new Response(
          JSON.stringify({ error: 'Missing required parameters' }),
          {
            status: 400,
            headers: { 
              'Content-Type': 'application/json',
              'Access-Control-Allow-Origin': '*'
            },
          },
        )
      }

      const session = await stripeService.createPortalSession(userId, returnUrl)

      if (!session) {
        return new Response(
          JSON.stringify({ error: 'Failed to create portal session' }),
          {
            status: 500,
            headers: { 
              'Content-Type': 'application/json',
              'Access-Control-Allow-Origin': '*'
            },
          },
        )
      }

      return new Response(JSON.stringify({ url: session.url }), {
        headers: { 
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
      })
    }
    
    else if (action === 'subscription-status') {
      // Get subscription status
      const userId = url.searchParams.get('userId')
      
      if (!userId) {
        return new Response(
          JSON.stringify({ error: 'Missing userId parameter' }),
          {
            status: 400,
            headers: { 
              'Content-Type': 'application/json',
              'Access-Control-Allow-Origin': '*'
            },
          },
        )
      }

      const status = await stripeService.getSubscriptionStatus(userId)

      return new Response(JSON.stringify(status), {
        headers: { 
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
      })
    }
    
    else {
      return new Response(
        JSON.stringify({ error: 'Invalid action parameter' }),
        {
          status: 400,
          headers: { 
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*'
          },
        },
      )
    }

  } catch (error) {
    console.error('Edge function error:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error', message: error.message }),
      {
        status: 500,
        headers: { 
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
      },
    )
  }
})