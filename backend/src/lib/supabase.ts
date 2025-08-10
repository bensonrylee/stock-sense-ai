import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

const supabaseUrl = process.env.SUPABASE_URL!;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!supabaseUrl || !supabaseServiceRoleKey) {
  throw new Error('Missing Supabase environment variables');
}

// Service role client for server-side operations
export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
});

// Regular client for user operations
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY!;
export const supabase = createClient(supabaseUrl, supabaseAnonKey);

/**
 * Database Types
 */
export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          email: string;
          full_name: string | null;
          avatar_url: string | null;
          subscription_tier: 'free' | 'pro' | 'premium';
          subscription_status: 'active' | 'inactive' | 'cancelled' | 'past_due';
          stripe_customer_id: string | null;
          subscription_id: string | null;
          current_period_start: string | null;
          current_period_end: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email: string;
          full_name?: string | null;
          avatar_url?: string | null;
          subscription_tier?: 'free' | 'pro' | 'premium';
          subscription_status?: 'active' | 'inactive' | 'cancelled' | 'past_due';
          stripe_customer_id?: string | null;
          subscription_id?: string | null;
          current_period_start?: string | null;
          current_period_end?: string | null;
        };
        Update: {
          email?: string;
          full_name?: string | null;
          avatar_url?: string | null;
          subscription_tier?: 'free' | 'pro' | 'premium';
          subscription_status?: 'active' | 'inactive' | 'cancelled' | 'past_due';
          stripe_customer_id?: string | null;
          subscription_id?: string | null;
          current_period_start?: string | null;
          current_period_end?: string | null;
        };
      };
      stocks: {
        Row: {
          symbol: string;
          name: string;
          sector: string | null;
          market_cap: number | null;
          current_price: number | null;
          volume: number | null;
          avg_volume: number | null;
          beta: number | null;
          pe_ratio: number | null;
          last_updated: string;
          created_at: string;
        };
        Insert: {
          symbol: string;
          name: string;
          sector?: string | null;
          market_cap?: number | null;
          current_price?: number | null;
          volume?: number | null;
          avg_volume?: number | null;
          beta?: number | null;
          pe_ratio?: number | null;
        };
        Update: {
          name?: string;
          sector?: string | null;
          market_cap?: number | null;
          current_price?: number | null;
          volume?: number | null;
          avg_volume?: number | null;
          beta?: number | null;
          pe_ratio?: number | null;
        };
      };
      unusual_activity: {
        Row: {
          id: string;
          symbol: string;
          contract_id: string | null;
          volume_oi_ratio: number | null;
          premium_paid: number | null;
          unusual_score: number | null;
          smart_money_confidence: number | null;
          volume_multiple: number | null;
          execution_type: 'sweep' | 'block' | 'regular' | null;
          aggressor: 'buyer' | 'seller' | 'unknown' | null;
          potential_strategy: string | null;
          flags: string[] | null;
          historical_context: string | null;
          price_at_detection: number | null;
          price_1day: number | null;
          price_3day: number | null;
          price_7day: number | null;
          outcome_direction: 'up' | 'down' | 'neutral' | null;
          outcome_magnitude: number | null;
          detected_at: string;
        };
        Insert: {
          symbol: string;
          contract_id?: string | null;
          volume_oi_ratio?: number | null;
          premium_paid?: number | null;
          unusual_score?: number | null;
          smart_money_confidence?: number | null;
          volume_multiple?: number | null;
          execution_type?: 'sweep' | 'block' | 'regular' | null;
          aggressor?: 'buyer' | 'seller' | 'unknown' | null;
          potential_strategy?: string | null;
          flags?: string[] | null;
          historical_context?: string | null;
          price_at_detection?: number | null;
          price_1day?: number | null;
          price_3day?: number | null;
          price_7day?: number | null;
          outcome_direction?: 'up' | 'down' | 'neutral' | null;
          outcome_magnitude?: number | null;
        };
        Update: {
          price_1day?: number | null;
          price_3day?: number | null;
          price_7day?: number | null;
          outcome_direction?: 'up' | 'down' | 'neutral' | null;
          outcome_magnitude?: number | null;
        };
      };
      options_flow: {
        Row: {
          id: string;
          symbol: string;
          strike: number;
          expiration_date: string;
          option_type: 'call' | 'put';
          volume: number;
          open_interest: number | null;
          premium: number | null;
          total_premium: number | null;
          execution_type: 'sweep' | 'block' | 'regular' | null;
          aggressor: 'buyer' | 'seller' | 'unknown' | null;
          unusual_score: number | null;
          timestamp: string;
        };
        Insert: {
          symbol: string;
          strike: number;
          expiration_date: string;
          option_type: 'call' | 'put';
          volume: number;
          open_interest?: number | null;
          premium?: number | null;
          total_premium?: number | null;
          execution_type?: 'sweep' | 'block' | 'regular' | null;
          aggressor?: 'buyer' | 'seller' | 'unknown' | null;
          unusual_score?: number | null;
        };
        Update: {
          volume?: number;
          open_interest?: number | null;
          premium?: number | null;
          total_premium?: number | null;
        };
      };
      watchlists: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          symbols: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          name?: string;
          symbols?: string[];
        };
        Update: {
          name?: string;
          symbols?: string[];
        };
      };
      alert_configs: {
        Row: {
          id: string;
          user_id: string;
          symbol: string | null;
          min_unusual_score: number | null;
          min_premium: number | null;
          option_types: string[] | null;
          execution_types: string[] | null;
          email_alerts: boolean | null;
          browser_notifications: boolean | null;
          webhook_url: string | null;
          active: boolean | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          symbol?: string | null;
          min_unusual_score?: number | null;
          min_premium?: number | null;
          option_types?: string[] | null;
          execution_types?: string[] | null;
          email_alerts?: boolean | null;
          browser_notifications?: boolean | null;
          webhook_url?: string | null;
          active?: boolean | null;
        };
        Update: {
          symbol?: string | null;
          min_unusual_score?: number | null;
          min_premium?: number | null;
          option_types?: string[] | null;
          execution_types?: string[] | null;
          email_alerts?: boolean | null;
          browser_notifications?: boolean | null;
          webhook_url?: string | null;
          active?: boolean | null;
        };
      };
      api_usage: {
        Row: {
          id: string;
          user_id: string;
          endpoint: string;
          symbol: string | null;
          request_params: any | null;
          response_time_ms: number | null;
          credits_used: number | null;
          subscription_tier: string | null;
          created_at: string;
        };
        Insert: {
          user_id: string;
          endpoint: string;
          symbol?: string | null;
          request_params?: any | null;
          response_time_ms?: number | null;
          credits_used?: number | null;
          subscription_tier?: string | null;
        };
        Update: {
          response_time_ms?: number | null;
        };
      };
      feature_access: {
        Row: {
          id: string;
          user_id: string;
          feature_name: string;
          access_granted: boolean | null;
          usage_count: number | null;
          usage_limit: number | null;
          reset_date: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          feature_name: string;
          access_granted?: boolean | null;
          usage_count?: number | null;
          usage_limit?: number | null;
          reset_date?: string | null;
        };
        Update: {
          access_granted?: boolean | null;
          usage_count?: number | null;
          usage_limit?: number | null;
          reset_date?: string | null;
        };
      };
    };
  };
}

export type Tables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Row'];
export type Inserts<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Insert'];
export type Updates<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Update'];