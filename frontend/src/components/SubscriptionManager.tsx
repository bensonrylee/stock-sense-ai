import React, { useState } from 'react';
import { useTier } from './AuthWrapper';
import { supabase } from '../services/supabase';

interface PlanFeatures {
  name: string;
  price: string;
  interval: string;
  features: string[];
  buttonText: string;
  buttonColor: string;
  popular?: boolean;
}

const PLANS: PlanFeatures[] = [
  {
    name: 'Free',
    price: '$0',
    interval: '/month',
    features: [
      '100 API calls per day',
      '15-minute data refresh',
      'Basic unusual activity alerts',
      'Limited options flow data',
      'Community support'
    ],
    buttonText: 'Current Plan',
    buttonColor: 'bg-gray-400'
  },
  {
    name: 'Pro',
    price: '$29',
    interval: '/month',
    features: [
      '2,000 API calls per day',
      '1-minute data refresh',
      'Real-time unusual activity alerts',
      'Full options flow tracking',
      'Pattern recognition',
      'Email support',
      'Historical data access'
    ],
    buttonText: 'Upgrade to Pro',
    buttonColor: 'bg-blue-600 hover:bg-blue-700',
    popular: true
  },
  {
    name: 'Premium',
    price: '$99',
    interval: '/month',
    features: [
      'Unlimited API calls',
      '5-second data refresh',
      'Priority real-time alerts',
      'Advanced analytics dashboard',
      'Smart money confidence scoring',
      'Backtested performance metrics',
      'Custom alert webhooks',
      'Priority support',
      'API access'
    ],
    buttonText: 'Upgrade to Premium',
    buttonColor: 'bg-purple-600 hover:bg-purple-700'
  }
];

export const SubscriptionManager: React.FC = () => {
  const { tier, user, apiUsage, refreshApiUsage } = useTier();
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleUpgrade = async (planName: string) => {
    if (!user) return;

    setLoading(planName);
    setError(null);

    try {
      // Create Stripe checkout session via Supabase function
      const { data, error } = await supabase.functions.invoke('stripe-webhook', {
        body: {
          action: 'create_checkout_session',
          plan: planName.toLowerCase(),
          user_id: user.id,
          success_url: `${window.location.origin}/dashboard?upgrade=success`,
          cancel_url: `${window.location.origin}/subscription`
        }
      });

      if (error) throw error;

      if (data?.checkout_url) {
        // Redirect to Stripe checkout
        window.location.href = data.checkout_url;
      } else {
        throw new Error('No checkout URL returned');
      }
    } catch (err) {
      console.error('Error creating checkout session:', err);
      setError(err instanceof Error ? err.message : 'Failed to create checkout session');
    } finally {
      setLoading(null);
    }
  };

  const handleManageBilling = async () => {
    if (!user) return;

    setLoading('billing');
    setError(null);

    try {
      // Create customer portal session
      const { data, error } = await supabase.functions.invoke('stripe-webhook', {
        body: {
          action: 'create_portal_session',
          user_id: user.id,
          return_url: `${window.location.origin}/subscription`
        }
      });

      if (error) throw error;

      if (data?.portal_url) {
        window.location.href = data.portal_url;
      } else {
        throw new Error('No portal URL returned');
      }
    } catch (err) {
      console.error('Error creating portal session:', err);
      setError(err instanceof Error ? err.message : 'Failed to create portal session');
    } finally {
      setLoading(null);
    }
  };

  const getUsagePercentage = () => {
    const total = apiUsage.callsToday + apiUsage.callsRemaining;
    return total > 0 ? (apiUsage.callsToday / total) * 100 : 0;
  };

  const getUsageColor = () => {
    const percentage = getUsagePercentage();
    if (percentage >= 90) return 'bg-red-500';
    if (percentage >= 70) return 'bg-yellow-500';
    return 'bg-green-500';
  };

  const formatResetTime = () => {
    if (!apiUsage.resetTime) return 'Unknown';
    
    const resetDate = new Date(apiUsage.resetTime);
    const now = new Date();
    const diff = resetDate.getTime() - now.getTime();
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    
    return `${hours}h ${minutes}m`;
  };

  return (
    <div className="subscription-manager">
      <div className="manager-header">
        <h2>📊 Subscription & Usage</h2>
        <div className="current-tier">
          <span className="tier-label">Current Plan:</span>
          <span className={`tier-badge tier-${tier}`}>
            {tier.charAt(0).toUpperCase() + tier.slice(1)}
          </span>
        </div>
      </div>

      {error && (
        <div className="error-message">
          <span className="error-icon">⚠️</span>
          {error}
        </div>
      )}

      {/* API Usage Section */}
      <div className="usage-section">
        <h3>📈 Today's API Usage</h3>
        <div className="usage-stats">
          <div className="usage-card">
            <div className="usage-number">{apiUsage.callsToday.toLocaleString()}</div>
            <div className="usage-label">Calls Made</div>
          </div>
          <div className="usage-card">
            <div className="usage-number">{apiUsage.callsRemaining.toLocaleString()}</div>
            <div className="usage-label">Calls Remaining</div>
          </div>
          <div className="usage-card">
            <div className="usage-number">{formatResetTime()}</div>
            <div className="usage-label">Until Reset</div>
          </div>
        </div>

        <div className="usage-bar-container">
          <div className="usage-bar">
            <div 
              className={`usage-fill ${getUsageColor()}`}
              style={{ width: `${getUsagePercentage()}%` }}
            ></div>
          </div>
          <div className="usage-percentage">
            {getUsagePercentage().toFixed(1)}% used
          </div>
        </div>

        <button 
          onClick={refreshApiUsage}
          className="refresh-usage-btn"
          disabled={loading === 'refresh'}
        >
          {loading === 'refresh' ? '🔄 Refreshing...' : '🔄 Refresh Usage'}
        </button>
      </div>

      {/* Billing Management - Only show for paid tiers */}
      {tier !== 'free' && (
        <div className="billing-section">
          <h3>💳 Billing Management</h3>
          <p>Manage your subscription, view invoices, and update payment methods.</p>
          <button 
            onClick={handleManageBilling}
            className="manage-billing-btn"
            disabled={loading === 'billing'}
          >
            {loading === 'billing' ? 'Opening Portal...' : 'Manage Billing'}
          </button>
        </div>
      )}

      {/* Plans Grid */}
      <div className="plans-section">
        <h3>💎 Available Plans</h3>
        <div className="plans-grid">
          {PLANS.map((plan) => {
            const isCurrent = plan.name.toLowerCase() === tier;
            const isUpgrade = !isCurrent && 
              ((tier === 'free' && plan.name !== 'Free') ||
               (tier === 'pro' && plan.name === 'Premium'));
            
            return (
              <div 
                key={plan.name}
                className={`plan-card ${plan.popular ? 'popular' : ''} ${isCurrent ? 'current' : ''}`}
              >
                {plan.popular && (
                  <div className="popular-badge">Most Popular</div>
                )}
                
                <div className="plan-header">
                  <h4 className="plan-name">{plan.name}</h4>
                  <div className="plan-price">
                    {plan.price}
                    <span className="plan-interval">{plan.interval}</span>
                  </div>
                </div>

                <div className="plan-features">
                  {plan.features.map((feature, idx) => (
                    <div key={idx} className="feature-item">
                      <span className="feature-check">✓</span>
                      {feature}
                    </div>
                  ))}
                </div>

                <button
                  onClick={() => isUpgrade ? handleUpgrade(plan.name) : undefined}
                  disabled={isCurrent || loading === plan.name || !isUpgrade}
                  className={`plan-button ${plan.buttonColor} ${
                    isCurrent ? 'current-plan' : ''
                  } ${!isUpgrade && !isCurrent ? 'disabled' : ''}`}
                >
                  {loading === plan.name ? (
                    <>
                      <span className="loading-spinner"></span>
                      Processing...
                    </>
                  ) : (
                    isCurrent ? 'Current Plan' : plan.buttonText
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Benefits by Tier */}
      <div className="benefits-section">
        <h3>🚀 Feature Comparison</h3>
        <div className="benefits-table">
          <div className="benefits-header">
            <div className="benefit-feature">Feature</div>
            <div className="benefit-tier">Free</div>
            <div className="benefit-tier">Pro</div>
            <div className="benefit-tier">Premium</div>
          </div>
          
          <div className="benefits-row">
            <div className="benefit-feature">API Calls per Day</div>
            <div className="benefit-tier">100</div>
            <div className="benefit-tier">2,000</div>
            <div className="benefit-tier">Unlimited</div>
          </div>
          
          <div className="benefits-row">
            <div className="benefit-feature">Data Refresh Rate</div>
            <div className="benefit-tier">15 minutes</div>
            <div className="benefit-tier">1 minute</div>
            <div className="benefit-tier">5 seconds</div>
          </div>
          
          <div className="benefits-row">
            <div className="benefit-feature">Real-time Updates</div>
            <div className="benefit-tier">❌</div>
            <div className="benefit-tier">✅</div>
            <div className="benefit-tier">✅ Priority</div>
          </div>
          
          <div className="benefits-row">
            <div className="benefit-feature">Smart Money Analytics</div>
            <div className="benefit-tier">Basic</div>
            <div className="benefit-tier">Advanced</div>
            <div className="benefit-tier">Full Suite</div>
          </div>
          
          <div className="benefits-row">
            <div className="benefit-feature">Historical Backtesting</div>
            <div className="benefit-tier">❌</div>
            <div className="benefit-tier">Limited</div>
            <div className="benefit-tier">Complete</div>
          </div>
        </div>
      </div>

      {/* Upgrade Incentives */}
      {tier === 'free' && apiUsage.callsRemaining < 20 && (
        <div className="upgrade-prompt">
          <div className="prompt-icon">⚡</div>
          <div className="prompt-content">
            <h4>Running Low on API Calls!</h4>
            <p>You have {apiUsage.callsRemaining} calls remaining today. Upgrade to Pro for 2,000 daily calls or Premium for unlimited access.</p>
            <button 
              onClick={() => handleUpgrade('Pro')}
              className="prompt-button"
              disabled={loading === 'Pro'}
            >
              {loading === 'Pro' ? 'Processing...' : 'Upgrade Now'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default SubscriptionManager;