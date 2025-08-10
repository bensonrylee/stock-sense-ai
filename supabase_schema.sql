-- =============================================
-- StockSense AI Database Schema
-- =============================================

-- Enable necessary extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- =============================================
-- User Management & Subscriptions
-- =============================================

-- User profiles (extends auth.users)
CREATE TABLE public.profiles (
  id UUID REFERENCES auth.users ON DELETE CASCADE PRIMARY KEY,
  email TEXT NOT NULL,
  full_name TEXT,
  avatar_url TEXT,
  subscription_tier TEXT DEFAULT 'free' CHECK (subscription_tier IN ('free', 'pro', 'premium')),
  subscription_status TEXT DEFAULT 'inactive' CHECK (subscription_status IN ('active', 'inactive', 'cancelled', 'past_due')),
  stripe_customer_id TEXT UNIQUE,
  subscription_id TEXT,
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- User watchlists
CREATE TABLE public.watchlists (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'My Watchlist',
  symbols TEXT[] DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- =============================================
-- Options Data Tables
-- =============================================

-- Stocks master table
CREATE TABLE public.stocks (
  symbol TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sector TEXT,
  market_cap BIGINT,
  current_price DECIMAL(10,2),
  volume BIGINT,
  avg_volume BIGINT,
  beta DECIMAL(5,3),
  pe_ratio DECIMAL(6,2),
  last_updated TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Options contracts
CREATE TABLE public.options_contracts (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  symbol TEXT NOT NULL REFERENCES public.stocks(symbol),
  strike DECIMAL(8,2) NOT NULL,
  expiration_date DATE NOT NULL,
  option_type TEXT NOT NULL CHECK (option_type IN ('call', 'put')),
  bid DECIMAL(8,3),
  ask DECIMAL(8,3),
  last_price DECIMAL(8,3),
  volume INTEGER DEFAULT 0,
  open_interest INTEGER DEFAULT 0,
  implied_volatility DECIMAL(6,4),
  
  -- Greeks
  delta DECIMAL(6,4),
  gamma DECIMAL(8,6),
  theta DECIMAL(8,6),
  vega DECIMAL(8,6),
  rho DECIMAL(8,6),
  
  timestamp TIMESTAMPTZ DEFAULT NOW(),
  
  -- Composite index for efficient queries
  UNIQUE(symbol, strike, expiration_date, option_type, timestamp)
);

-- Unusual options activity
CREATE TABLE public.unusual_activity (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  symbol TEXT NOT NULL REFERENCES public.stocks(symbol),
  contract_id UUID REFERENCES public.options_contracts(id),
  
  -- Activity metrics
  volume_oi_ratio DECIMAL(8,2),
  premium_paid BIGINT,
  unusual_score INTEGER CHECK (unusual_score >= 1 AND unusual_score <= 10),
  smart_money_confidence INTEGER CHECK (smart_money_confidence >= 0 AND smart_money_confidence <= 100),
  volume_multiple DECIMAL(6,2),
  
  -- Pattern information
  execution_type TEXT CHECK (execution_type IN ('sweep', 'block', 'regular')),
  aggressor TEXT CHECK (aggressor IN ('buyer', 'seller', 'unknown')),
  potential_strategy TEXT,
  
  -- Analysis flags
  flags TEXT[],
  historical_context TEXT,
  
  -- Outcomes tracking
  price_at_detection DECIMAL(10,2),
  price_1day DECIMAL(10,2),
  price_3day DECIMAL(10,2),
  price_7day DECIMAL(10,2),
  outcome_direction TEXT CHECK (outcome_direction IN ('up', 'down', 'neutral')),
  outcome_magnitude DECIMAL(5,2),
  
  detected_at TIMESTAMPTZ DEFAULT NOW(),
  
  -- Prevent duplicates
  UNIQUE(symbol, contract_id, detected_at)
);

-- Options flow (real-time trading activity)
CREATE TABLE public.options_flow (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  symbol TEXT NOT NULL REFERENCES public.stocks(symbol),
  
  -- Contract details
  strike DECIMAL(8,2) NOT NULL,
  expiration_date DATE NOT NULL,
  option_type TEXT NOT NULL CHECK (option_type IN ('call', 'put')),
  
  -- Trade details
  volume INTEGER NOT NULL,
  open_interest INTEGER,
  premium DECIMAL(8,3),
  total_premium BIGINT, -- volume * premium * 100
  
  -- Execution details
  execution_type TEXT CHECK (execution_type IN ('sweep', 'block', 'regular')),
  aggressor TEXT CHECK (aggressor IN ('buyer', 'seller', 'unknown')),
  
  -- Scoring
  unusual_score INTEGER CHECK (unusual_score >= 1 AND unusual_score <= 10),
  
  timestamp TIMESTAMPTZ DEFAULT NOW()
);

-- Pattern detections
CREATE TABLE public.pattern_detections (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  symbol TEXT NOT NULL REFERENCES public.stocks(symbol),
  pattern_type TEXT NOT NULL CHECK (pattern_type IN ('sweep', 'block', 'repeat_strike', 'spread_building', 'rolling')),
  confidence_score INTEGER CHECK (confidence_score >= 0 AND confidence_score <= 100),
  description TEXT,
  strikes DECIMAL(8,2)[],
  total_volume INTEGER,
  estimated_intent TEXT CHECK (estimated_intent IN ('bullish', 'bearish', 'hedge', 'volatility_play')),
  
  -- Pattern context
  contracts_involved INTEGER,
  timeframe_seconds INTEGER,
  total_premium BIGINT,
  
  detected_at TIMESTAMPTZ DEFAULT NOW()
);

-- =============================================
-- User Alerts & Preferences
-- =============================================

-- Alert configurations
CREATE TABLE public.alert_configs (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  symbol TEXT REFERENCES public.stocks(symbol),
  
  -- Alert conditions
  min_unusual_score INTEGER DEFAULT 6,
  min_premium BIGINT DEFAULT 100000, -- $100K minimum
  option_types TEXT[] DEFAULT '{"call", "put"}',
  execution_types TEXT[] DEFAULT '{"sweep", "block", "regular"}',
  
  -- Notification preferences
  email_alerts BOOLEAN DEFAULT FALSE,
  browser_notifications BOOLEAN DEFAULT TRUE,
  webhook_url TEXT,
  
  active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Alert history (delivered alerts)
CREATE TABLE public.alert_history (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  alert_config_id UUID REFERENCES public.alert_configs(id) ON DELETE SET NULL,
  unusual_activity_id UUID REFERENCES public.unusual_activity(id),
  
  alert_type TEXT NOT NULL CHECK (alert_type IN ('unusual_activity', 'pattern_detection', 'price_movement')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  
  -- Delivery status
  delivered_email BOOLEAN DEFAULT FALSE,
  delivered_browser BOOLEAN DEFAULT FALSE,
  delivered_webhook BOOLEAN DEFAULT FALSE,
  
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- =============================================
-- Premium Features & Usage Tracking
-- =============================================

-- API usage tracking
CREATE TABLE public.api_usage (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  
  -- Request details
  symbol TEXT,
  request_params JSONB,
  response_time_ms INTEGER,
  
  -- Billing tracking
  credits_used INTEGER DEFAULT 1,
  subscription_tier TEXT,
  
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Premium features access
CREATE TABLE public.feature_access (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  feature_name TEXT NOT NULL CHECK (feature_name IN (
    'real_time_flow', 
    'advanced_patterns', 
    'historical_analysis',
    'api_access',
    'custom_alerts',
    'market_scanner'
  )),
  access_granted BOOLEAN DEFAULT FALSE,
  usage_count INTEGER DEFAULT 0,
  usage_limit INTEGER,
  reset_date DATE,
  
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  
  UNIQUE(user_id, feature_name)
);

-- =============================================
-- Indexes for Performance
-- =============================================

-- Stocks indexes
CREATE INDEX idx_stocks_sector ON public.stocks(sector);
CREATE INDEX idx_stocks_market_cap ON public.stocks(market_cap);
CREATE INDEX idx_stocks_last_updated ON public.stocks(last_updated);

-- Options contracts indexes
CREATE INDEX idx_options_symbol_expiration ON public.options_contracts(symbol, expiration_date);
CREATE INDEX idx_options_symbol_timestamp ON public.options_contracts(symbol, timestamp DESC);
CREATE INDEX idx_options_volume ON public.options_contracts(volume) WHERE volume > 1000;
CREATE INDEX idx_options_open_interest ON public.options_contracts(open_interest) WHERE open_interest > 1000;

-- Unusual activity indexes
CREATE INDEX idx_unusual_activity_symbol ON public.unusual_activity(symbol);
CREATE INDEX idx_unusual_activity_score ON public.unusual_activity(unusual_score DESC);
CREATE INDEX idx_unusual_activity_detected_at ON public.unusual_activity(detected_at DESC);
CREATE INDEX idx_unusual_activity_premium ON public.unusual_activity(premium_paid DESC);

-- Options flow indexes
CREATE INDEX idx_options_flow_symbol ON public.options_flow(symbol);
CREATE INDEX idx_options_flow_timestamp ON public.options_flow(timestamp DESC);
CREATE INDEX idx_options_flow_score ON public.options_flow(unusual_score DESC);

-- Pattern detections indexes
CREATE INDEX idx_patterns_symbol ON public.pattern_detections(symbol);
CREATE INDEX idx_patterns_type ON public.pattern_detections(pattern_type);
CREATE INDEX idx_patterns_detected_at ON public.pattern_detections(detected_at DESC);

-- User-related indexes
CREATE INDEX idx_watchlists_user_id ON public.watchlists(user_id);
CREATE INDEX idx_alert_configs_user_id ON public.alert_configs(user_id);
CREATE INDEX idx_alert_configs_symbol ON public.alert_configs(symbol) WHERE active = true;
CREATE INDEX idx_alert_history_user_id ON public.alert_history(user_id);
CREATE INDEX idx_api_usage_user_id ON public.api_usage(user_id);
CREATE INDEX idx_api_usage_created_at ON public.api_usage(created_at DESC);

-- =============================================
-- Row Level Security (RLS)
-- =============================================

-- Enable RLS on all user tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.watchlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alert_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alert_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.api_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feature_access ENABLE ROW LEVEL SECURITY;

-- Profiles policies
CREATE POLICY "Users can view own profile" ON public.profiles
  FOR SELECT USING (auth.uid() = id);

CREATE POLICY "Users can update own profile" ON public.profiles
  FOR UPDATE USING (auth.uid() = id);

-- Watchlists policies
CREATE POLICY "Users can manage own watchlists" ON public.watchlists
  FOR ALL USING (auth.uid() = user_id);

-- Alert configs policies
CREATE POLICY "Users can manage own alerts" ON public.alert_configs
  FOR ALL USING (auth.uid() = user_id);

-- Alert history policies
CREATE POLICY "Users can view own alert history" ON public.alert_history
  FOR SELECT USING (auth.uid() = user_id);

-- API usage policies
CREATE POLICY "Users can view own API usage" ON public.api_usage
  FOR SELECT USING (auth.uid() = user_id);

-- Feature access policies
CREATE POLICY "Users can view own feature access" ON public.feature_access
  FOR SELECT USING (auth.uid() = user_id);

-- =============================================
-- Functions & Triggers
-- =============================================

-- Function to handle new user signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, avatar_url)
  VALUES (
    NEW.id,
    NEW.email,
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'avatar_url'
  );
  
  -- Create default watchlist
  INSERT INTO public.watchlists (user_id, name, symbols)
  VALUES (NEW.id, 'My Watchlist', '{"AAPL", "GOOGL", "MSFT", "TSLA"}');
  
  -- Initialize feature access for free tier
  INSERT INTO public.feature_access (user_id, feature_name, access_granted, usage_limit)
  VALUES 
    (NEW.id, 'real_time_flow', true, 100),
    (NEW.id, 'advanced_patterns', false, 0),
    (NEW.id, 'historical_analysis', false, 0),
    (NEW.id, 'api_access', false, 0),
    (NEW.id, 'custom_alerts', true, 5),
    (NEW.id, 'market_scanner', false, 0);
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Trigger for new user signup
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Function to update timestamps
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply updated_at triggers
CREATE TRIGGER update_profiles_updated_at 
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_watchlists_updated_at 
  BEFORE UPDATE ON public.watchlists
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_alert_configs_updated_at 
  BEFORE UPDATE ON public.alert_configs
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_feature_access_updated_at 
  BEFORE UPDATE ON public.feature_access
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- =============================================
-- Initial Data
-- =============================================

-- Insert popular stocks
INSERT INTO public.stocks (symbol, name, sector) VALUES
  ('AAPL', 'Apple Inc.', 'Technology'),
  ('GOOGL', 'Alphabet Inc.', 'Technology'),
  ('MSFT', 'Microsoft Corporation', 'Technology'),
  ('AMZN', 'Amazon.com Inc.', 'Consumer Discretionary'),
  ('TSLA', 'Tesla Inc.', 'Consumer Discretionary'),
  ('META', 'Meta Platforms Inc.', 'Communication Services'),
  ('NVDA', 'NVIDIA Corporation', 'Technology'),
  ('AMD', 'Advanced Micro Devices', 'Technology'),
  ('SPY', 'SPDR S&P 500 ETF', 'ETF'),
  ('QQQ', 'Invesco QQQ Trust', 'ETF')
ON CONFLICT (symbol) DO NOTHING;