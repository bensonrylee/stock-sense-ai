-- =============================================
-- StockSense AI Real-Time Data Pipeline Schema
-- Phase 2: Real-time flow tracking and backtest validation
-- =============================================

-- Enable necessary extensions for real-time features
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- =============================================
-- Options Snapshots for Flow Detection
-- =============================================

-- Store options chain snapshots for flow comparison
CREATE TABLE IF NOT EXISTS public.options_snapshots (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  symbol TEXT NOT NULL,
  strike DECIMAL(10,2) NOT NULL,
  expiration DATE NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('call', 'put')),
  volume BIGINT DEFAULT 0,
  open_interest BIGINT DEFAULT 0,
  last_price DECIMAL(8,4),
  bid DECIMAL(8,4),
  ask DECIMAL(8,4),
  implied_volatility DECIMAL(6,4),
  timestamp TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for fast flow detection queries
CREATE INDEX IF NOT EXISTS idx_options_snapshots_symbol_time ON public.options_snapshots(symbol, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_options_snapshots_lookup ON public.options_snapshots(symbol, strike, expiration, type, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_options_snapshots_cleanup ON public.options_snapshots(timestamp);

-- =============================================
-- Enhanced Options Flow Table
-- =============================================

-- Extend the existing options_flow table with real-time flow detection
ALTER TABLE public.options_flow ADD COLUMN IF NOT EXISTS volume_change BIGINT DEFAULT 0;
ALTER TABLE public.options_flow ADD COLUMN IF NOT EXISTS oi_change BIGINT DEFAULT 0;
ALTER TABLE public.options_flow ADD COLUMN IF NOT EXISTS smart_money_confidence INTEGER DEFAULT 0;

-- Add indexes for real-time queries
CREATE INDEX IF NOT EXISTS idx_options_flow_realtime ON public.options_flow(symbol, timestamp DESC, unusual_score DESC);
CREATE INDEX IF NOT EXISTS idx_options_flow_unusual ON public.options_flow(unusual_score DESC, timestamp DESC) WHERE unusual_score >= 7;

-- =============================================
-- Signal Outcomes for Backtest Validation
-- =============================================

-- Track actual outcomes of unusual activity signals
CREATE TABLE IF NOT EXISTS public.signal_outcomes (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  activity_id UUID NOT NULL REFERENCES public.unusual_activity(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  signal_date TIMESTAMPTZ NOT NULL,
  signal_price DECIMAL(10,2) NOT NULL,
  option_type TEXT CHECK (option_type IN ('call', 'put')),
  unusual_score DECIMAL(3,1),
  premium_paid BIGINT,
  execution_type TEXT,
  
  -- Price tracking at different intervals
  price_1day DECIMAL(10,2),
  price_3day DECIMAL(10,2),
  price_7day DECIMAL(10,2),
  price_30day DECIMAL(10,2),
  
  -- Calculated returns
  return_1day DECIMAL(8,4),
  return_3day DECIMAL(8,4),
  return_7day DECIMAL(8,4),
  return_30day DECIMAL(8,4),
  
  -- Directional correctness
  directional_correct_1day BOOLEAN,
  directional_correct_3day BOOLEAN,
  directional_correct_7day BOOLEAN,
  directional_correct_30day BOOLEAN,
  
  -- Overall assessment
  overall_outcome TEXT CHECK (overall_outcome IN ('success', 'failure', 'partial')),
  accuracy_score INTEGER CHECK (accuracy_score >= 0 AND accuracy_score <= 100),
  
  last_updated TIMESTAMPTZ DEFAULT NOW(),
  
  UNIQUE(activity_id)
);

-- Indexes for backtest queries
CREATE INDEX IF NOT EXISTS idx_signal_outcomes_symbol ON public.signal_outcomes(symbol);
CREATE INDEX IF NOT EXISTS idx_signal_outcomes_date ON public.signal_outcomes(signal_date DESC);
CREATE INDEX IF NOT EXISTS idx_signal_outcomes_score ON public.signal_outcomes(unusual_score DESC);
CREATE INDEX IF NOT EXISTS idx_signal_outcomes_accuracy ON public.signal_outcomes(accuracy_score DESC);

-- =============================================
-- Backtest Metrics for Algorithm Performance
-- =============================================

-- Store aggregate backtest performance metrics
CREATE TABLE IF NOT EXISTS public.backtest_metrics (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  calculation_date TIMESTAMPTZ DEFAULT NOW(),
  
  -- Overall metrics
  total_signals INTEGER NOT NULL,
  
  -- Accuracy by time horizon
  accuracy_1day DECIMAL(5,2),
  accuracy_3day DECIMAL(5,2),
  accuracy_7day DECIMAL(5,2),
  accuracy_30day DECIMAL(5,2),
  
  -- Accuracy by signal strength
  high_score_accuracy DECIMAL(5,2), -- Score >= 8
  medium_score_accuracy DECIMAL(5,2), -- Score 6-7
  low_score_accuracy DECIMAL(5,2), -- Score 5-6
  
  -- Accuracy by execution type
  sweep_accuracy DECIMAL(5,2),
  block_accuracy DECIMAL(5,2),
  regular_accuracy DECIMAL(5,2),
  
  -- Accuracy by option type
  call_accuracy DECIMAL(5,2),
  put_accuracy DECIMAL(5,2),
  
  -- Average returns
  avg_return_1day DECIMAL(8,4),
  avg_return_3day DECIMAL(8,4),
  avg_return_7day DECIMAL(8,4),
  avg_return_30day DECIMAL(8,4),
  
  -- Top performers (JSON)
  best_signals JSONB,
  worst_signals JSONB
);

-- Index for metrics queries
CREATE INDEX IF NOT EXISTS idx_backtest_metrics_date ON public.backtest_metrics(calculation_date DESC);

-- =============================================
-- Real-time Alerts and Notifications
-- =============================================

-- Enhanced user alerts with real-time capabilities
ALTER TABLE public.user_alerts ADD COLUMN IF NOT EXISTS priority INTEGER DEFAULT 1 CHECK (priority BETWEEN 1 AND 5);
ALTER TABLE public.user_alerts ADD COLUMN IF NOT EXISTS channels TEXT[] DEFAULT '{"app"}'; -- app, email, webhook
ALTER TABLE public.user_alerts ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

-- Index for active alerts
CREATE INDEX IF NOT EXISTS idx_user_alerts_active ON public.user_alerts(user_id, read, expires_at) WHERE read = false AND (expires_at IS NULL OR expires_at > NOW());

-- =============================================
-- RLS Policies for Real-time Tables
-- =============================================

-- Enable RLS on new tables
ALTER TABLE public.options_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signal_outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backtest_metrics ENABLE ROW LEVEL SECURITY;

-- Options snapshots policies (service role only)
CREATE POLICY "Service role can manage options snapshots" 
ON public.options_snapshots 
FOR ALL 
TO service_role 
USING (true) 
WITH CHECK (true);

-- Signal outcomes policies
CREATE POLICY "Service role can manage signal outcomes" 
ON public.signal_outcomes 
FOR ALL 
TO service_role 
USING (true) 
WITH CHECK (true);

-- Users can view signal outcomes (public research data)
CREATE POLICY "Users can view signal outcomes" 
ON public.signal_outcomes 
FOR SELECT 
TO authenticated 
USING (true);

-- Backtest metrics policies
CREATE POLICY "Service role can manage backtest metrics" 
ON public.backtest_metrics 
FOR ALL 
TO service_role 
USING (true) 
WITH CHECK (true);

-- Users can view backtest metrics
CREATE POLICY "Users can view backtest metrics" 
ON public.backtest_metrics 
FOR SELECT 
TO authenticated 
USING (true);

-- =============================================
-- Real-time Triggers and Functions
-- =============================================

-- Function to clean up old snapshots
CREATE OR REPLACE FUNCTION public.cleanup_old_snapshots()
RETURNS INTEGER AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  -- Keep only last 2 hours of snapshots per symbol
  DELETE FROM public.options_snapshots 
  WHERE timestamp < NOW() - INTERVAL '2 hours';
  
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

-- Function to broadcast unusual flow events
CREATE OR REPLACE FUNCTION public.broadcast_unusual_flow()
RETURNS TRIGGER AS $$
BEGIN
  -- Only broadcast high-scoring events
  IF NEW.unusual_score >= 7 THEN
    -- Broadcast to symbol-specific channel
    PERFORM pg_notify(
      'options_flow_' || NEW.symbol,
      json_build_object(
        'id', NEW.id,
        'symbol', NEW.symbol,
        'strike', NEW.strike,
        'type', NEW.option_type,
        'score', NEW.unusual_score,
        'premium', NEW.total_premium,
        'execution_type', NEW.execution_type,
        'timestamp', NEW.timestamp
      )::text
    );
    
    -- Broadcast to market-wide channel for premium users
    PERFORM pg_notify(
      'market_unusual_flow',
      json_build_object(
        'symbol', NEW.symbol,
        'score', NEW.unusual_score,
        'premium', NEW.total_premium,
        'timestamp', NEW.timestamp
      )::text
    );
  END IF;
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger for real-time flow broadcasting
DROP TRIGGER IF EXISTS trigger_broadcast_unusual_flow ON public.options_flow;
CREATE TRIGGER trigger_broadcast_unusual_flow
  AFTER INSERT ON public.options_flow
  FOR EACH ROW EXECUTE FUNCTION public.broadcast_unusual_flow();

-- Function to auto-update signal outcomes
CREATE OR REPLACE FUNCTION public.update_signal_outcome_status()
RETURNS TRIGGER AS $$
BEGIN
  -- Calculate overall outcome when price data is updated
  IF NEW.price_7day IS NOT NULL AND OLD.price_7day IS NULL THEN
    -- Calculate 7-day outcome
    UPDATE public.signal_outcomes 
    SET 
      overall_outcome = CASE
        WHEN (NEW.price_7day - signal_price) / signal_price > 0.02 AND option_type = 'call' THEN 'success'
        WHEN (NEW.price_7day - signal_price) / signal_price < -0.02 AND option_type = 'put' THEN 'success'
        WHEN ABS((NEW.price_7day - signal_price) / signal_price) < 0.01 THEN 'partial'
        ELSE 'failure'
      END,
      last_updated = NOW()
    WHERE activity_id = NEW.id;
  END IF;
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger to update signal outcomes
DROP TRIGGER IF EXISTS trigger_update_signal_outcome ON public.unusual_activity;
CREATE TRIGGER trigger_update_signal_outcome
  AFTER UPDATE ON public.unusual_activity
  FOR EACH ROW EXECUTE FUNCTION public.update_signal_outcome_status();

-- =============================================
-- Scheduled Jobs Setup (SQL for reference)
-- =============================================

-- These would be executed in Supabase SQL editor to set up cron jobs

/*
-- Schedule options flow detection every minute during market hours
SELECT cron.schedule(
  'options-flow-detection',
  '* 9-16 * * 1-5', -- Every minute, 9am-4pm, Mon-Fri EST
  $$SELECT net.http_post(
    url:='https://huntkdmbjonwwsbqffuk.supabase.co/functions/v1/options-flow?action=detect',
    headers:='{"Authorization": "Bearer ' || current_setting('app.service_role_key') || '"}'::jsonb
  )$$
);

-- Schedule market scanner every 5 minutes during market hours  
SELECT cron.schedule(
  'market-wide-scanner',
  '*/5 9-16 * * 1-5', -- Every 5 min, 9am-4pm, Mon-Fri EST
  $$SELECT net.http_post(
    url:='https://huntkdmbjonwwsbqffuk.supabase.co/functions/v1/market-scanner?action=scan',
    headers:='{"Authorization": "Bearer ' || current_setting('app.service_role_key') || '"}'::jsonb
  )$$
);

-- Schedule backtest validation daily at market close
SELECT cron.schedule(
  'backtest-validation',
  '30 16 * * 1-5', -- 4:30 PM EST, Mon-Fri (after market close)
  $$SELECT net.http_post(
    url:='https://huntkdmbjonwwsbqffuk.supabase.co/functions/v1/backtest-validator?action=validate',
    headers:='{"Authorization": "Bearer ' || current_setting('app.service_role_key') || '"}'::jsonb
  )$$
);

-- Schedule cleanup of old snapshots every hour
SELECT cron.schedule(
  'cleanup-snapshots',
  '0 * * * *', -- Every hour
  'SELECT public.cleanup_old_snapshots();'
);
*/

-- =============================================
-- Grants for Real-time Functions
-- =============================================

-- Grant permissions for new tables
GRANT SELECT ON public.options_snapshots TO authenticated;
GRANT SELECT ON public.signal_outcomes TO authenticated;
GRANT SELECT ON public.backtest_metrics TO authenticated;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- =============================================
-- Comments and Documentation
-- =============================================

COMMENT ON TABLE public.options_snapshots IS 'Options chain snapshots for real-time flow detection';
COMMENT ON TABLE public.signal_outcomes IS 'Tracks actual market outcomes of unusual activity signals for backtesting';
COMMENT ON TABLE public.backtest_metrics IS 'Aggregate performance metrics of the unusual activity detection algorithm';

COMMENT ON FUNCTION public.cleanup_old_snapshots() IS 'Removes old options snapshots to prevent database bloat';
COMMENT ON FUNCTION public.broadcast_unusual_flow() IS 'Broadcasts high-scoring unusual activity via PostgreSQL NOTIFY for real-time updates';
COMMENT ON FUNCTION public.update_signal_outcome_status() IS 'Automatically updates signal outcome status when price data is available';

-- =============================================
-- Sample Cron Job Configuration Output
-- =============================================

-- Create a view to show recommended cron job settings
CREATE OR REPLACE VIEW public.recommended_cron_jobs AS
SELECT 
  'options-flow-detection' as job_name,
  '* 9-16 * * 1-5' as schedule,
  'Every minute during market hours' as description,
  'https://huntkdmbjonwwsbqffuk.supabase.co/functions/v1/options-flow?action=detect' as endpoint
UNION ALL
SELECT 
  'market-wide-scanner',
  '*/5 9-16 * * 1-5',
  'Every 5 minutes during market hours',
  'https://huntkdmbjonwwsbqffuk.supabase.co/functions/v1/market-scanner?action=scan'
UNION ALL
SELECT 
  'backtest-validation',
  '30 16 * * 1-5',
  'Daily at 4:30 PM EST after market close',
  'https://huntkdmbjonwwsbqffuk.supabase.co/functions/v1/backtest-validator?action=validate'
UNION ALL
SELECT 
  'cleanup-snapshots',
  '0 * * * *',
  'Hourly cleanup of old data',
  'SELECT public.cleanup_old_snapshots();';

COMMENT ON VIEW public.recommended_cron_jobs IS 'Recommended cron job configuration for StockSense AI real-time pipeline';