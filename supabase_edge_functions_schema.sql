-- =============================================
-- StockSense AI Edge Functions Database Schema Extensions
-- =============================================
-- Add these tables to support Supabase Edge Functions

-- Market data cache for tier-based caching
CREATE TABLE IF NOT EXISTS public.market_data_cache (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  cache_key TEXT NOT NULL UNIQUE,
  symbol TEXT NOT NULL,
  data JSONB NOT NULL,
  user_tier TEXT DEFAULT 'free' CHECK (user_tier IN ('free', 'pro', 'premium', 'system')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Index for fast cache lookups
CREATE INDEX IF NOT EXISTS idx_market_data_cache_key ON public.market_data_cache(cache_key);
CREATE INDEX IF NOT EXISTS idx_market_data_cache_expires ON public.market_data_cache(expires_at);
CREATE INDEX IF NOT EXISTS idx_market_data_cache_symbol ON public.market_data_cache(symbol);

-- Market scan results for scheduled scanning
CREATE TABLE IF NOT EXISTS public.market_scan_results (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  symbol TEXT NOT NULL,
  current_price DECIMAL(10,2),
  unusual_activity_count INTEGER DEFAULT 0,
  top_unusual_score DECIMAL(3,1),
  total_premium BIGINT DEFAULT 0,
  dominant_pattern TEXT,
  sentiment TEXT CHECK (sentiment IN ('bullish', 'bearish', 'neutral')),
  risk_level TEXT CHECK (risk_level IN ('low', 'medium', 'high')),
  scan_timestamp TIMESTAMPTZ DEFAULT NOW()
);

-- Index for market scan results
CREATE INDEX IF NOT EXISTS idx_market_scan_results_timestamp ON public.market_scan_results(scan_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_market_scan_results_symbol ON public.market_scan_results(symbol);
CREATE INDEX IF NOT EXISTS idx_market_scan_results_score ON public.market_scan_results(top_unusual_score DESC);

-- User alerts table for notifications
CREATE TABLE IF NOT EXISTS public.user_alerts (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  alert_type TEXT NOT NULL,
  symbol TEXT,
  message TEXT NOT NULL,
  data JSONB,
  read BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Index for user alerts
CREATE INDEX IF NOT EXISTS idx_user_alerts_user_id ON public.user_alerts(user_id);
CREATE INDEX IF NOT EXISTS idx_user_alerts_created_at ON public.user_alerts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_alerts_unread ON public.user_alerts(user_id, read, created_at DESC);

-- =============================================
-- RLS Policies for Edge Functions Tables
-- =============================================

-- Enable RLS
ALTER TABLE public.market_data_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.market_scan_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_alerts ENABLE ROW LEVEL SECURITY;

-- Market data cache policies
-- Allow service role to manage all cache data
CREATE POLICY "Service role can manage market data cache" 
ON public.market_data_cache 
FOR ALL 
TO service_role 
USING (true) 
WITH CHECK (true);

-- Users can only read non-premium cached data unless they have premium access
CREATE POLICY "Users can read appropriate tier cache data" 
ON public.market_data_cache 
FOR SELECT 
TO authenticated 
USING (
  user_tier = 'free' OR 
  user_tier = 'system' OR
  (user_tier = 'pro' AND (
    SELECT subscription_tier FROM public.profiles 
    WHERE id = auth.uid()
  ) IN ('pro', 'premium')) OR
  (user_tier = 'premium' AND (
    SELECT subscription_tier FROM public.profiles 
    WHERE id = auth.uid()
  ) = 'premium')
);

-- Market scan results policies
-- Allow service role to manage all scan results
CREATE POLICY "Service role can manage market scan results" 
ON public.market_scan_results 
FOR ALL 
TO service_role 
USING (true) 
WITH CHECK (true);

-- Users can read all scan results (this is public market data)
CREATE POLICY "Users can read market scan results" 
ON public.market_scan_results 
FOR SELECT 
TO authenticated 
USING (true);

-- User alerts policies
-- Users can only see their own alerts
CREATE POLICY "Users can view their own alerts" 
ON public.user_alerts 
FOR SELECT 
TO authenticated 
USING (auth.uid() = user_id);

-- Users can update their own alerts (mark as read)
CREATE POLICY "Users can update their own alerts" 
ON public.user_alerts 
FOR UPDATE 
TO authenticated 
USING (auth.uid() = user_id);

-- Service role can manage all alerts
CREATE POLICY "Service role can manage all alerts" 
ON public.user_alerts 
FOR ALL 
TO service_role 
USING (true) 
WITH CHECK (true);

-- =============================================
-- Functions for Edge Functions Support
-- =============================================

-- Function to clean up expired cache entries
CREATE OR REPLACE FUNCTION public.cleanup_expired_cache()
RETURNS INTEGER AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM public.market_data_cache 
  WHERE expires_at < NOW();
  
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

-- Function to get user subscription tier
CREATE OR REPLACE FUNCTION public.get_user_tier(user_uuid UUID)
RETURNS TEXT AS $$
DECLARE
  user_tier TEXT;
BEGIN
  SELECT subscription_tier INTO user_tier
  FROM public.profiles
  WHERE id = user_uuid;
  
  RETURN COALESCE(user_tier, 'free');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Function to check feature access
CREATE OR REPLACE FUNCTION public.check_user_feature_access(
  user_uuid UUID,
  feature_name TEXT
)
RETURNS BOOLEAN AS $$
DECLARE
  has_access BOOLEAN;
  current_usage INTEGER;
  usage_limit INTEGER;
BEGIN
  SELECT 
    fa.access_granted,
    COALESCE(fa.usage_count, 0),
    fa.usage_limit
  INTO 
    has_access,
    current_usage,
    usage_limit
  FROM public.feature_access fa
  WHERE fa.user_id = user_uuid 
    AND fa.feature_name = feature_name;
  
  -- If no record exists, user has no access
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  
  -- Check if access is granted and within usage limits
  IF has_access AND (usage_limit IS NULL OR current_usage < usage_limit) THEN
    RETURN TRUE;
  ELSE
    RETURN FALSE;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Function to increment feature usage
CREATE OR REPLACE FUNCTION public.increment_feature_usage(
  p_user_id UUID,
  p_feature_name TEXT
)
RETURNS VOID AS $$
BEGIN
  UPDATE public.feature_access
  SET 
    usage_count = COALESCE(usage_count, 0) + 1,
    updated_at = NOW()
  WHERE 
    user_id = p_user_id 
    AND feature_name = p_feature_name;
    
  -- If no record exists, this is a no-op
  -- The application should ensure proper feature access records exist
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =============================================
-- Scheduled Jobs (Using pg_cron if available)
-- =============================================

-- Note: These would be set up in Supabase dashboard or via SQL
-- Example scheduled jobs for edge functions:

-- Clean up expired cache every hour
-- SELECT cron.schedule('cleanup-cache', '0 * * * *', 'SELECT public.cleanup_expired_cache();');

-- Run market scanner every 5 minutes during market hours (9:30 AM - 4:00 PM ET)
-- SELECT cron.schedule('market-scan', '*/5 9-16 * * 1-5', 'SELECT net.http_post(url := ''https://your-project.supabase.co/functions/v1/market-scanner?action=scan'', headers := ''{"Authorization": "Bearer YOUR_ANON_KEY"}'');');

-- =============================================
-- Grants for Edge Functions
-- =============================================

-- Grant necessary permissions to authenticated users
GRANT SELECT ON public.market_data_cache TO authenticated;
GRANT SELECT ON public.market_scan_results TO authenticated;
GRANT SELECT, UPDATE ON public.user_alerts TO authenticated;

-- Grant full access to service role (used by edge functions)
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- =============================================
-- Comments for Documentation
-- =============================================

COMMENT ON TABLE public.market_data_cache IS 'Tier-based caching for market data with automatic expiration';
COMMENT ON TABLE public.market_scan_results IS 'Results from scheduled market scans for unusual options activity';
COMMENT ON TABLE public.user_alerts IS 'User notifications and alerts from market scanning and unusual activity detection';

COMMENT ON FUNCTION public.cleanup_expired_cache() IS 'Removes expired cache entries to prevent database bloat';
COMMENT ON FUNCTION public.get_user_tier(UUID) IS 'Returns user subscription tier for feature access control';
COMMENT ON FUNCTION public.check_user_feature_access(UUID, TEXT) IS 'Checks if user has access to specific feature within usage limits';
COMMENT ON FUNCTION public.increment_feature_usage(UUID, TEXT) IS 'Increments usage count for feature billing and limits';

-- =============================================
-- Sample Data for Testing
-- =============================================

-- Insert some sample cache data for testing
INSERT INTO public.market_data_cache (cache_key, symbol, data, user_tier, expires_at) VALUES
('stock_AAPL_free', 'AAPL', '{"symbol": "AAPL", "price": 150.00, "change": 2.5}', 'free', NOW() + INTERVAL '15 minutes'),
('stock_AAPL_pro', 'AAPL', '{"symbol": "AAPL", "price": 150.00, "change": 2.5, "volume": 50000000}', 'pro', NOW() + INTERVAL '1 minute'),
('options_AAPL_premium', 'AAPL', '{"symbol": "AAPL", "chains": {}, "unusualActivity": []}', 'premium', NOW() + INTERVAL '5 seconds')
ON CONFLICT (cache_key) DO NOTHING;