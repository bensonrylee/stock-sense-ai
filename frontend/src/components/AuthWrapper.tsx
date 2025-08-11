import React, { useState, useEffect, createContext, useContext } from 'react';
import { Auth } from '@supabase/auth-ui-react';
import { ThemeSupa } from '@supabase/auth-ui-shared';
import { supabase } from '../services/supabase';
import type { User, Session } from '@supabase/supabase-js';

interface TierContextType {
  tier: 'free' | 'pro' | 'premium';
  user: User | null;
  session: Session | null;
  loading: boolean;
  apiUsage: {
    callsToday: number;
    callsRemaining: number;
    resetTime: string;
  };
  refreshApiUsage: () => Promise<void>;
}

const TierContext = createContext<TierContextType>({
  tier: 'free',
  user: null,
  session: null,
  loading: true,
  apiUsage: {
    callsToday: 0,
    callsRemaining: 0,
    resetTime: ''
  },
  refreshApiUsage: async () => {}
});

export const useTier = () => useContext(TierContext);

interface AuthWrapperProps {
  children: React.ReactNode;
}

export const AuthWrapper: React.FC<AuthWrapperProps> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [tier, setTier] = useState<'free' | 'pro' | 'premium'>('free');
  const [loading, setLoading] = useState(true);
  const [apiUsage, setApiUsage] = useState({
    callsToday: 0,
    callsRemaining: 0,
    resetTime: ''
  });

  useEffect(() => {
    // Get initial session
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (error) {
        console.error('Error getting session:', error);
      } else {
        setSession(session);
        setUser(session?.user || null);
        if (session) {
          loadUserTier(session.user.id);
          loadApiUsage(session.user.id);
        }
      }
      setLoading(false);
    });

    // Listen for auth changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      console.log('Auth state changed:', event, session);
      setSession(session);
      setUser(session?.user || null);
      
      if (session && event === 'SIGNED_IN') {
        await loadUserTier(session.user.id);
        await loadApiUsage(session.user.id);
      } else if (event === 'SIGNED_OUT') {
        setTier('free');
        setApiUsage({
          callsToday: 0,
          callsRemaining: 0,
          resetTime: ''
        });
      }
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  const loadUserTier = async (userId: string) => {
    try {
      const { data, error } = await supabase
        .from('users')
        .select('subscription_tier')
        .eq('id', userId)
        .single();

      if (error) {
        console.error('Error loading user tier:', error);
        // If user doesn't exist in our users table, create them
        if (error.code === 'PGRST116') {
          await createUserProfile(userId);
        }
      } else {
        setTier(data?.subscription_tier || 'free');
      }
    } catch (error) {
      console.error('Error in loadUserTier:', error);
    }
  };

  const createUserProfile = async (userId: string) => {
    try {
      const { error } = await supabase
        .from('users')
        .insert({
          id: userId,
          subscription_tier: 'free',
          stripe_customer_id: null,
          created_at: new Date().toISOString()
        });

      if (error) {
        console.error('Error creating user profile:', error);
      } else {
        setTier('free');
      }
    } catch (error) {
      console.error('Error in createUserProfile:', error);
    }
  };

  const loadApiUsage = async (userId: string) => {
    try {
      const { data, error } = await supabase
        .from('user_usage')
        .select('*')
        .eq('user_id', userId)
        .gte('date', new Date().toISOString().split('T')[0])
        .single();

      if (error && error.code !== 'PGRST116') {
        console.error('Error loading API usage:', error);
        return;
      }

      const usage = data || { api_calls: 0 };
      const limits = getTierLimits(tier);
      const remaining = Math.max(0, limits.dailyApiCalls - usage.api_calls);

      // Calculate reset time (midnight)
      const now = new Date();
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(0, 0, 0, 0);

      setApiUsage({
        callsToday: usage.api_calls,
        callsRemaining: remaining,
        resetTime: tomorrow.toISOString()
      });
    } catch (error) {
      console.error('Error in loadApiUsage:', error);
    }
  };

  const refreshApiUsage = async () => {
    if (user) {
      await loadApiUsage(user.id);
    }
  };

  const getTierLimits = (userTier: 'free' | 'pro' | 'premium') => {
    switch (userTier) {
      case 'premium':
        return {
          dailyApiCalls: 10000,
          cacheRefreshRate: 5, // seconds
          realtimeUpdates: true,
          advancedFeatures: true
        };
      case 'pro':
        return {
          dailyApiCalls: 2000,
          cacheRefreshRate: 60, // seconds
          realtimeUpdates: true,
          advancedFeatures: false
        };
      case 'free':
      default:
        return {
          dailyApiCalls: 100,
          cacheRefreshRate: 900, // 15 minutes
          realtimeUpdates: false,
          advancedFeatures: false
        };
    }
  };

  if (loading) {
    return (
      <div className="auth-loading">
        <div className="spinner"></div>
        <p>Loading StockSense AI...</p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="auth-container">
        <div className="auth-header">
          <h1>🧠 StockSense AI</h1>
          <p>Advanced Options Flow Analysis & Unusual Activity Detection</p>
        </div>
        
        <div className="auth-form">
          <Auth
            supabaseClient={supabase}
            appearance={{ 
              theme: ThemeSupa,
              variables: {
                default: {
                  colors: {
                    brand: '#8b5cf6',
                    brandAccent: '#7c3aed'
                  }
                }
              }
            }}
            providers={[]}
            redirectTo={window.location.origin}
          />
        </div>

        <div className="auth-features">
          <h3>What you'll get:</h3>
          <div className="features-grid">
            <div className="feature">
              <span className="feature-icon">🌊</span>
              <div>
                <strong>Real-Time Options Flow</strong>
                <p>Live tracking of unusual options activity with smart money detection</p>
              </div>
            </div>
            <div className="feature">
              <span className="feature-icon">🎯</span>
              <div>
                <strong>Unusual Activity Alerts</strong>
                <p>Advanced scoring algorithm with 10-factor analysis</p>
              </div>
            </div>
            <div className="feature">
              <span className="feature-icon">📈</span>
              <div>
                <strong>Black-Scholes Analytics</strong>
                <p>Complete Greeks calculation and implied volatility analysis</p>
              </div>
            </div>
            <div className="feature">
              <span className="feature-icon">🔬</span>
              <div>
                <strong>Backtested Performance</strong>
                <p>Proven algorithm accuracy with historical validation</p>
              </div>
            </div>
          </div>
        </div>

        <div className="auth-footer">
          <p>Free tier includes 100 API calls per day</p>
          <p>Upgrade to Pro or Premium for unlimited access</p>
        </div>
      </div>
    );
  }

  const contextValue: TierContextType = {
    tier,
    user,
    session,
    loading,
    apiUsage,
    refreshApiUsage
  };

  return (
    <TierContext.Provider value={contextValue}>
      {children}
    </TierContext.Provider>
  );
};

export default AuthWrapper;