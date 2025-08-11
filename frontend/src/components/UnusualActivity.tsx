import React, { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../services/supabase';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  RadialBarChart,
  RadialBar,
  PolarAngleAxis,
  Cell
} from 'recharts';
import './UnusualActivity.css';

interface UnusualActivityItem {
  contract: {
    strike: number;
    type: 'call' | 'put';
    expiration: string;
    volume: number;
    openInterest: number;
    volumeOIRatio: number;
    premiumPaid: number;
    impliedVolatility: number;
    greeks: {
      delta: number;
      gamma: number;
      theta: number;
      vega: number;
    };
  };
  score: number;
  flags: string[];
  volumeMultiple: number;
  smartMoneyConfidence: number;
  potentialStrategy: string;
  historicalContext: string;
  smartMoneyIndicators?: {
    orderSize: string;
    executionQuality: string;
    timing: string;
    priceImprovement: boolean;
    hiddenLiquidity: boolean;
    confidence: number;
  };
  historicalComparison?: {
    isUnusual: boolean;
    percentile: number;
    similarPatterns: number;
    averageOutcome: {
      direction: string;
      magnitude: number;
      timeframe: number;
    };
  };
}

interface UnusualActivityProps {
  symbol: string;
  currentPrice: number;
}

export const UnusualActivity: React.FC<UnusualActivityProps> = ({ symbol, currentPrice }) => {
  const [selectedActivity, setSelectedActivity] = useState<UnusualActivityItem | null>(null);
  const [minScore, setMinScore] = useState(5);
  const [showHistorical, setShowHistorical] = useState(false);
  const [historicalAccuracy, setHistoricalAccuracy] = useState<any>(null);

  // Fetch unusual activity data
  const { data: activityData, isLoading, refetch } = useQuery({
    queryKey: ['unusualActivity', symbol, minScore],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke('options-analysis', {
        body: { 
          symbol,
          action: 'unusual',
          minScore 
        }
      });
      
      if (error) throw error;
      
      return {
        unusualActivity: data?.unusual_activity?.map((item: any) => ({
          contract: {
            strike: item.strike || 0,
            type: item.potential_strategy?.includes('call') ? 'call' : 'put',
            expiration: item.detected_at || new Date().toISOString(),
            volume: item.volume || 0,
            openInterest: item.open_interest || 0,
            volumeOIRatio: item.volume / Math.max(item.open_interest, 1),
            premiumPaid: item.premium_paid || 0,
            impliedVolatility: 0.3, // Would need IV calculation
            greeks: {
              delta: 0.5,
              gamma: 0.1,
              theta: -0.05,
              vega: 0.2
            }
          },
          score: item.unusual_score || 0,
          flags: [item.execution_type, ...(item.sentiment_flags || [])],
          volumeMultiple: item.volume / Math.max(item.open_interest * 0.1, 1),
          smartMoneyConfidence: item.smart_money_confidence || 0,
          potentialStrategy: item.potential_strategy || 'Unknown',
          historicalContext: item.historical_context || 'No historical data available',
          smartMoneyIndicators: {
            orderSize: item.premium_paid > 1000000 ? 'Large' : 'Medium',
            executionQuality: item.execution_type === 'sweep' ? 'Aggressive' : 'Passive',
            timing: 'Market Hours',
            priceImprovement: false,
            hiddenLiquidity: false,
            confidence: item.smart_money_confidence || 0
          }
        })) || [],
        aggregateMetrics: {
          putCallRatio: data?.put_call_ratio || 1.0,
          skewDirection: data?.skew_direction || 'neutral',
          averageIV: data?.average_iv || 0.3,
          totalVolume: data?.total_volume || 0
        }
      };
    },
    refetchInterval: 60000,
    enabled: !!symbol
  });

  // Fetch market-wide unusual activity
  const { data: marketData } = useQuery({
    queryKey: ['marketUnusual'],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke('market-scanner', {
        body: { 
          action: 'scan',
          limit: 10, 
          minScore: 7 
        }
      });
      
      if (error) throw error;
      
      return {
        marketSentiment: {
          sentiment: data?.market_sentiment || 'Neutral'
        },
        topUnusualActivity: data?.top_unusual?.map((item: any) => ({
          symbol: item.symbol,
          type: item.potential_strategy?.includes('call') ? 'call' : 'put',
          strike: item.strike || 0,
          score: item.unusual_score || 0,
          premiumPaid: item.premium_paid || 0
        })) || []
      };
    },
    refetchInterval: 120000
  });

  // Fetch historical accuracy data
  const { data: backtestData } = useQuery({
    queryKey: ['backtestMetrics'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('backtest_metrics')
        .select('*')
        .order('calculation_date', { ascending: false })
        .limit(1);
      
      if (error) throw error;
      return data?.[0] || null;
    },
    refetchInterval: 300000 // Refetch every 5 minutes
  });

  // Set up realtime subscription for new unusual activity
  useEffect(() => {
    if (!symbol) return;

    const channel = supabase
      .channel(`unusual-activity-${symbol}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'unusual_activity',
          filter: `symbol=eq.${symbol}`
        },
        (payload) => {
          console.log('New unusual activity detected:', payload.new);
          // Trigger a refetch to get the latest data
          refetch();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [symbol, refetch]);

  const getSeverityIcon = (score: number) => {
    if (score >= 8) return '🔥';
    if (score >= 6) return '⚡';
    if (score >= 4) return '⚠️';
    return '📊';
  };

  const getSeverityClass = (score: number) => {
    if (score >= 8) return 'extreme';
    if (score >= 6) return 'high';
    if (score >= 4) return 'moderate';
    return 'low';
  };

  const formatExpiration = (expiration: string) => {
    const date = new Date(expiration);
    const daysToExp = Math.ceil((date.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
    return `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} (${daysToExp}d)`;
  };

  const getMoneyness = (strike: number, type: 'call' | 'put') => {
    const diff = strike - currentPrice;
    const percent = (Math.abs(diff) / currentPrice) * 100;
    
    if (type === 'call') {
      if (diff > 0) return { status: 'OTM', percent, color: '#f59e0b' };
      return { status: 'ITM', percent, color: '#10b981' };
    } else {
      if (diff < 0) return { status: 'OTM', percent, color: '#f59e0b' };
      return { status: 'ITM', percent, color: '#10b981' };
    }
  };

  // Prepare IV chart data
  const prepareIVData = (activities: UnusualActivityItem[]) => {
    return activities
      .slice(0, 10)
      .map(a => ({
        strike: a.contract.strike,
        iv: (a.contract.impliedVolatility * 100).toFixed(1),
        type: a.contract.type
      }))
      .sort((a, b) => a.strike - b.strike);
  };

  // Prepare volume comparison data
  const prepareVolumeData = (activity: UnusualActivityItem) => {
    const avgVolume = activity.contract.openInterest * 0.1; // Estimated average
    return [
      { name: 'Today', value: activity.contract.volume, fill: '#8b5cf6' },
      { name: 'Average', value: avgVolume, fill: '#e5e7eb' },
      { name: 'Open Interest', value: activity.contract.openInterest, fill: '#6b7280' }
    ];
  };

  // Smart Money Confidence Meter
  const SmartMoneyMeter: React.FC<{ confidence: number }> = ({ confidence }) => {
    const data = [{ name: 'Confidence', value: confidence, fill: confidence > 70 ? '#10b981' : confidence > 40 ? '#f59e0b' : '#ef4444' }];
    
    return (
      <div className="smart-money-meter">
        <ResponsiveContainer width="100%" height={120}>
          <RadialBarChart cx="50%" cy="50%" innerRadius="60%" outerRadius="90%" data={data}>
            <PolarAngleAxis type="number" domain={[0, 100]} angleAxisId={0} tick={false} />
            <RadialBar dataKey="value" cornerRadius={10} fill={data[0].fill} />
            <text x="50%" y="50%" textAnchor="middle" dominantBaseline="middle" className="meter-text">
              <tspan x="50%" dy="-0.2em" fontSize="24" fontWeight="700">{confidence}%</tspan>
              <tspan x="50%" dy="1.5em" fontSize="12" fill="#6b7280">Smart Money</tspan>
            </text>
          </RadialBarChart>
        </ResponsiveContainer>
      </div>
    );
  };

  if (isLoading) {
    return (
      <div className="unusual-activity-container loading">
        <div className="spinner"></div>
        <p>Analyzing unusual options activity...</p>
      </div>
    );
  }

  const activities = activityData?.unusualActivity || [];

  return (
    <div className="unusual-activity-container">
      <div className="activity-header">
        <h2>🎯 Unusual Options Activity</h2>
        <div className="header-controls">
          <select 
            value={minScore} 
            onChange={(e) => setMinScore(Number(e.target.value))}
            className="score-filter"
          >
            <option value="3">Score 3+</option>
            <option value="5">Score 5+</option>
            <option value="7">Score 7+</option>
            <option value="8">Score 8+</option>
          </select>
          <button onClick={() => refetch()} className="refresh-btn">
            🔄 Refresh
          </button>
        </div>
      </div>

      {activityData?.aggregateMetrics && (
        <div className="aggregate-metrics">
          <div className="metric">
            <span className="metric-label">Put/Call Ratio</span>
            <span className={`metric-value ${activityData.aggregateMetrics.putCallRatio > 1 ? 'bearish' : 'bullish'}`}>
              {activityData.aggregateMetrics.putCallRatio.toFixed(2)}
            </span>
          </div>
          <div className="metric">
            <span className="metric-label">Skew Direction</span>
            <span className={`metric-value ${activityData.aggregateMetrics.skewDirection}`}>
              {activityData.aggregateMetrics.skewDirection.toUpperCase()}
            </span>
          </div>
          <div className="metric">
            <span className="metric-label">Average IV</span>
            <span className="metric-value">
              {(activityData.aggregateMetrics.averageIV * 100).toFixed(1)}%
            </span>
          </div>
          <div className="metric">
            <span className="metric-label">Total Volume</span>
            <span className="metric-value">
              {activityData.aggregateMetrics.totalVolume.toLocaleString()}
            </span>
          </div>
        </div>
      )}

      <div className="activity-grid">
        {activities.map((activity, idx) => {
          const moneyness = getMoneyness(activity.contract.strike, activity.contract.type);
          
          return (
            <div 
              key={idx}
              className={`activity-card severity-${getSeverityClass(activity.score)}`}
              onClick={() => setSelectedActivity(activity)}
            >
              <div className="card-header">
                <div className="severity-badge">
                  <span className="severity-icon">{getSeverityIcon(activity.score)}</span>
                  <span className="severity-score">{activity.score}/10</span>
                </div>
                <div className="contract-type">
                  <span className={`type-badge ${activity.contract.type}`}>
                    {activity.contract.type.toUpperCase()}
                  </span>
                  <span className="strike">${activity.contract.strike}</span>
                </div>
              </div>

              <div className="card-body">
                <div className="moneyness-indicator">
                  <span className="moneyness-status" style={{ color: moneyness.color }}>
                    {moneyness.status}
                  </span>
                  <span className="moneyness-percent">
                    {moneyness.percent.toFixed(1)}% from current
                  </span>
                </div>

                <div className="volume-bars">
                  <div className="volume-bar">
                    <div className="bar-label">Volume</div>
                    <div className="bar-container">
                      <div 
                        className="bar-fill volume"
                        style={{ width: `${Math.min(activity.contract.volumeOIRatio * 20, 100)}%` }}
                      ></div>
                      <span className="bar-value">{activity.contract.volume.toLocaleString()}</span>
                    </div>
                  </div>
                  <div className="volume-bar">
                    <div className="bar-label">V/OI Ratio</div>
                    <div className="bar-container">
                      <div 
                        className="bar-fill ratio"
                        style={{ width: `${Math.min(activity.contract.volumeOIRatio * 20, 100)}%` }}
                      ></div>
                      <span className="bar-value">{activity.contract.volumeOIRatio.toFixed(1)}x</span>
                    </div>
                  </div>
                </div>

                <div className="premium-paid">
                  <span className="premium-label">Premium Paid</span>
                  <span className="premium-value">
                    ${(activity.contract.premiumPaid / 1000).toFixed(0)}K
                  </span>
                </div>

                <div className="activity-flags">
                  {activity.flags.slice(0, 2).map((flag, i) => (
                    <span key={i} className="flag-chip">{flag}</span>
                  ))}
                </div>

                <SmartMoneyMeter confidence={activity.smartMoneyConfidence} />

                <div className="strategy-hint">
                  <span className="strategy-label">Potential Strategy:</span>
                  <span className="strategy-text">{activity.potentialStrategy}</span>
                </div>

                {activity.historicalComparison && (
                  <div className="historical-context">
                    <div className="percentile-badge">
                      {activity.historicalComparison.percentile}th percentile
                    </div>
                    <div className="context-text">
                      {activity.historicalContext}
                    </div>
                    {activity.historicalComparison.averageOutcome.direction !== 'neutral' && (
                      <div className="outcome-prediction">
                        <span className={`direction ${activity.historicalComparison.averageOutcome.direction}`}>
                          {activity.historicalComparison.averageOutcome.direction.toUpperCase()}
                        </span>
                        <span className="magnitude">
                          {activity.historicalComparison.averageOutcome.magnitude.toFixed(1)}%
                        </span>
                        <span className="timeframe">
                          in {activity.historicalComparison.averageOutcome.timeframe} days
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <div className="greeks-summary">
                  <div className="greek">Δ {activity.contract.greeks.delta.toFixed(2)}</div>
                  <div className="greek">Γ {activity.contract.greeks.gamma.toFixed(3)}</div>
                  <div className="greek">Θ {activity.contract.greeks.theta.toFixed(2)}</div>
                  <div className="greek">V {activity.contract.greeks.vega.toFixed(2)}</div>
                </div>

                <div className="expiration">
                  Expires: {formatExpiration(activity.contract.expiration)}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {activities.length === 0 && (
        <div className="no-activity">
          <p>No unusual options activity detected with score ≥ {minScore}</p>
        </div>
      )}

      {activities.length > 0 && (
        <div className="iv-skew-chart">
          <h3>Implied Volatility Skew</h3>
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={prepareIVData(activities)}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
              <XAxis 
                dataKey="strike" 
                label={{ value: 'Strike Price', position: 'insideBottom', offset: -5 }}
              />
              <YAxis 
                label={{ value: 'IV (%)', angle: -90, position: 'insideLeft' }}
              />
              <Tooltip />
              <Line 
                type="monotone" 
                dataKey="iv" 
                stroke="#8b5cf6" 
                strokeWidth={2}
                dot={{ fill: '#8b5cf6', r: 4 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {marketData && (
        <div className="market-wide-section">
          <h3>🌍 Market-Wide Unusual Activity</h3>
          <div className="market-sentiment">
            <span className="sentiment-label">Market Sentiment:</span>
            <span className={`sentiment-value ${marketData.marketSentiment.sentiment.toLowerCase().replace(' ', '-')}`}>
              {marketData.marketSentiment.sentiment}
            </span>
          </div>
          <div className="market-unusual-list">
            {marketData.topUnusualActivity.slice(0, 5).map((item: any, idx: number) => (
              <div key={idx} className="market-unusual-item">
                <span className="unusual-symbol">{item.symbol}</span>
                <span className={`unusual-type ${item.type}`}>
                  {item.type.toUpperCase()} ${item.strike}
                </span>
                <span className="unusual-score">
                  {getSeverityIcon(item.score)} {item.score}/10
                </span>
                <span className="unusual-premium">
                  ${(item.premiumPaid / 1000).toFixed(0)}K
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {backtestData && (
        <div className="backtest-accuracy-section">
          <h3>📈 Algorithm Performance</h3>
          <div className="accuracy-metrics">
            <div className="accuracy-grid">
              <div className="accuracy-card">
                <div className="accuracy-label">7-Day Accuracy</div>
                <div className={`accuracy-value ${backtestData.accuracy_7day >= 60 ? 'good' : backtestData.accuracy_7day >= 40 ? 'moderate' : 'poor'}`}>
                  {backtestData.accuracy_7day?.toFixed(1)}%
                </div>
              </div>
              <div className="accuracy-card">
                <div className="accuracy-label">High Score Signals</div>
                <div className="accuracy-value">
                  {backtestData.high_score_accuracy?.toFixed(1)}%
                </div>
              </div>
              <div className="accuracy-card">
                <div className="accuracy-label">Sweep Accuracy</div>
                <div className="accuracy-value">
                  {backtestData.sweep_accuracy?.toFixed(1)}%
                </div>
              </div>
              <div className="accuracy-card">
                <div className="accuracy-label">Total Signals</div>
                <div className="accuracy-value">
                  {backtestData.total_signals?.toLocaleString()}
                </div>
              </div>
            </div>
            <div className="accuracy-note">
              <span>Performance based on {backtestData.total_signals} backtested signals</span>
              <span className="last-updated">
                Updated: {new Date(backtestData.calculation_date).toLocaleDateString()}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default UnusualActivity;