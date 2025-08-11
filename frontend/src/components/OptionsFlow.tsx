import React, { useState, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../services/supabase';
import './OptionsFlow.css';

interface Greeks {
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  rho: number;
}

interface FlowItem {
  timestamp: string;
  strike: number;
  type: 'call' | 'put';
  expiration: string;
  volume: number;
  openInterest: number;
  volumeOIRatio: number;
  premiumPaid: number;
  executionType: 'sweep' | 'block' | 'regular';
  aggressor: 'buyer' | 'seller' | 'unknown';
  unusualScore: number;
  bid: number;
  ask: number;
  last: number;
  greeks: Greeks;
}

interface Pattern {
  type: string;
  confidence: number;
  description: string;
  strikes: number[];
  totalVolume: number;
  estimatedIntent: string;
}

interface OptionsFlowProps {
  symbol: string;
  currentPrice: number;
}

export const OptionsFlow: React.FC<OptionsFlowProps> = ({ symbol, currentPrice }) => {
  const [flows, setFlows] = useState<FlowItem[]>([]);
  const [patterns, setPatterns] = useState<Pattern[]>([]);
  const [filter, setFilter] = useState<'all' | 'calls' | 'puts'>('all');
  const [minPremium, setMinPremium] = useState(10000);
  const [selectedExpiration, setSelectedExpiration] = useState<string>('all');
  const [isConnected, setIsConnected] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const tableRef = useRef<HTMLDivElement>(null);
  const channelRef = useRef<any>(null);

  // Fetch initial flow data
  const { data: flowData, isLoading, refetch } = useQuery({
    queryKey: ['optionsFlow', symbol],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('options_flow')
        .select('*')
        .eq('symbol', symbol)
        .order('timestamp', { ascending: false })
        .limit(100);
      
      if (error) throw error;
      
      return { 
        flows: data?.map(item => ({
          timestamp: item.timestamp,
          strike: item.strike,
          type: item.option_type,
          expiration: item.expiration_date,
          volume: item.volume,
          openInterest: item.open_interest,
          volumeOIRatio: item.volume / Math.max(item.open_interest, 1),
          premiumPaid: item.total_premium,
          executionType: item.execution_type,
          aggressor: item.aggressor,
          unusualScore: item.unusual_score,
          bid: 0, // Would need to fetch from snapshots
          ask: 0,
          last: item.premium,
          greeks: {
            delta: 0.5, // Would need to calculate or store
            gamma: 0.1,
            theta: -0.05,
            vega: 0.2,
            rho: 0.01
          }
        })) || [],
        patterns: [] // Would need pattern detection service
      };
    },
    refetchInterval: 30000,
    enabled: !!symbol
  });

  // Setup Supabase Realtime connection
  useEffect(() => {
    if (!symbol) return;

    console.log(`Setting up realtime subscription for options flow: ${symbol}`);
    setIsConnected(true);

    // Subscribe to options flow for this symbol
    const channel = supabase
      .channel(`options-flow-${symbol}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'options_flow',
          filter: `symbol=eq.${symbol}`
        },
        (payload) => {
          console.log('New options flow:', payload.new);
          
          const newFlow: FlowItem = {
            timestamp: payload.new.timestamp,
            strike: payload.new.strike,
            type: payload.new.option_type,
            expiration: payload.new.expiration_date,
            volume: payload.new.volume,
            openInterest: payload.new.open_interest,
            volumeOIRatio: payload.new.volume / Math.max(payload.new.open_interest, 1),
            premiumPaid: payload.new.total_premium,
            executionType: payload.new.execution_type,
            aggressor: payload.new.aggressor,
            unusualScore: payload.new.unusual_score,
            bid: 0, // Would need to fetch from snapshots
            ask: 0,
            last: payload.new.premium,
            greeks: {
              delta: 0.5,
              gamma: 0.1,
              theta: -0.05,
              vega: 0.2,
              rho: 0.01
            }
          };
          
          setFlows(prev => [newFlow, ...prev].slice(0, 100));
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'unusual_activity',
          filter: `symbol=eq.${symbol}`
        },
        (payload) => {
          if (payload.new.unusual_score >= 7) {
            showNotification({
              type: payload.new.potential_strategy?.includes('call') ? 'call' : 'put',
              strike: payload.new.premium_paid,
              score: payload.new.unusual_score,
              flags: [payload.new.execution_type]
            });
          }
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          console.log(`Subscribed to realtime options flow for ${symbol}`);
          setIsConnected(true);
        } else if (status === 'CHANNEL_ERROR') {
          console.error(`Failed to subscribe to options flow for ${symbol}`);
          setIsConnected(false);
        }
      });

    channelRef.current = channel;

    return () => {
      console.log(`Unsubscribing from options flow: ${symbol}`);
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
      }
    };
  }, [symbol]);

  // Update flows when data is fetched
  useEffect(() => {
    if (flowData?.flows) {
      setFlows(flowData.flows);
    }
    if (flowData?.patterns) {
      setPatterns(flowData.patterns);
    }
  }, [flowData]);

  // Auto-scroll to top when new flow arrives
  useEffect(() => {
    if (autoScroll && tableRef.current && flows.length > 0) {
      tableRef.current.scrollTop = 0;
    }
  }, [flows, autoScroll]);

  const showNotification = (activity: any) => {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(`🔥 Unusual Options Activity: ${symbol}`, {
        body: `${activity.type.toUpperCase()} $${activity.strike} - Score: ${activity.score}/10\n${activity.flags.join(', ')}`,
        icon: '/icon.png',
        tag: `${symbol}-${activity.strike}`
      });
    }
  };

  // Request notification permission
  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, []);

  // Filter flows based on criteria
  const filteredFlows = flows.filter(flow => {
    if (filter !== 'all' && flow.type !== filter.slice(0, -1)) return false;
    if (flow.premiumPaid < minPremium) return false;
    if (selectedExpiration !== 'all' && flow.expiration !== selectedExpiration) return false;
    return true;
  });

  // Get unique expirations for filter
  const expirations = [...new Set(flows.map(f => f.expiration))].sort();

  const formatTime = (timestamp: string) => {
    const date = new Date(timestamp);
    return date.toLocaleTimeString('en-US', { 
      hour: '2-digit', 
      minute: '2-digit', 
      second: '2-digit' 
    });
  };

  const formatNumber = (num: number) => {
    if (num >= 1000000) return `${(num / 1000000).toFixed(2)}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(0)}K`;
    return num.toString();
  };

  const getFlowIntensity = (score: number) => {
    if (score >= 8) return 'extreme';
    if (score >= 6) return 'high';
    if (score >= 4) return 'moderate';
    return 'low';
  };

  const getMoneyness = (strike: number) => {
    const diff = ((strike - currentPrice) / currentPrice) * 100;
    if (Math.abs(diff) < 2) return 'ATM';
    if (diff > 0) return `${diff.toFixed(1)}% OTM`;
    return `${Math.abs(diff).toFixed(1)}% ITM`;
  };

  if (isLoading) {
    return (
      <div className="options-flow-container loading">
        <div className="spinner"></div>
        <p>Loading options flow...</p>
      </div>
    );
  }

  return (
    <div className="options-flow-container">
      <div className="flow-header">
        <h2>🌊 Real-Time Options Flow</h2>
        <div className="connection-status">
          <span className={`status-dot ${isConnected ? 'connected' : 'disconnected'}`}></span>
          {isConnected ? 'Live' : 'Reconnecting...'}
        </div>
      </div>

      {patterns.length > 0 && (
        <div className="patterns-section">
          <h3>📊 Detected Patterns</h3>
          <div className="patterns-grid">
            {patterns.slice(0, 3).map((pattern, idx) => (
              <div key={idx} className="pattern-card">
                <div className="pattern-type">{pattern.type.replace('_', ' ').toUpperCase()}</div>
                <div className="pattern-confidence">
                  Confidence: {pattern.confidence}%
                </div>
                <div className="pattern-description">{pattern.description}</div>
                <div className="pattern-intent intent-{pattern.estimatedIntent}">
                  {pattern.estimatedIntent.toUpperCase()}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flow-controls">
        <div className="filter-group">
          <label>Type:</label>
          <select value={filter} onChange={(e) => setFilter(e.target.value as any)}>
            <option value="all">All</option>
            <option value="calls">Calls Only</option>
            <option value="puts">Puts Only</option>
          </select>
        </div>

        <div className="filter-group">
          <label>Min Premium:</label>
          <select value={minPremium} onChange={(e) => setMinPremium(Number(e.target.value))}>
            <option value="0">All</option>
            <option value="10000">$10K+</option>
            <option value="50000">$50K+</option>
            <option value="100000">$100K+</option>
            <option value="500000">$500K+</option>
            <option value="1000000">$1M+</option>
          </select>
        </div>

        <div className="filter-group">
          <label>Expiration:</label>
          <select 
            value={selectedExpiration} 
            onChange={(e) => setSelectedExpiration(e.target.value)}
          >
            <option value="all">All Dates</option>
            {expirations.map(exp => (
              <option key={exp} value={exp}>
                {new Date(exp).toLocaleDateString('en-US', { 
                  month: 'short', 
                  day: 'numeric',
                  year: 'numeric'
                })}
              </option>
            ))}
          </select>
        </div>

        <div className="filter-group">
          <label>
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
            />
            Auto-scroll
          </label>
        </div>

        <button className="refresh-btn" onClick={() => refetch()}>
          🔄 Refresh
        </button>
      </div>

      <div className="flow-table-container" ref={tableRef}>
        <table className="flow-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Type</th>
              <th>Strike</th>
              <th>Exp</th>
              <th>Volume</th>
              <th>OI</th>
              <th>V/OI</th>
              <th>Premium</th>
              <th>Execution</th>
              <th>Side</th>
              <th>Greeks</th>
              <th>Score</th>
            </tr>
          </thead>
          <tbody>
            {filteredFlows.map((flow, idx) => (
              <tr 
                key={`${flow.timestamp}-${idx}`}
                className={`flow-row ${flow.type} intensity-${getFlowIntensity(flow.unusualScore)}`}
                onClick={() => handleFlowClick(flow)}
              >
                <td className="time">{formatTime(flow.timestamp)}</td>
                <td className={`type ${flow.type}`}>
                  {flow.type.toUpperCase()}
                </td>
                <td className="strike">
                  ${flow.strike}
                  <span className="moneyness">{getMoneyness(flow.strike)}</span>
                </td>
                <td className="expiration">
                  {new Date(flow.expiration).toLocaleDateString('en-US', { 
                    month: 'numeric',
                    day: 'numeric'
                  })}
                </td>
                <td className="volume">{formatNumber(flow.volume)}</td>
                <td className="oi">{formatNumber(flow.openInterest)}</td>
                <td className={`ratio ${flow.volumeOIRatio > 5 ? 'high' : ''}`}>
                  {flow.volumeOIRatio.toFixed(1)}x
                </td>
                <td className="premium">
                  ${formatNumber(flow.premiumPaid)}
                  {flow.premiumPaid >= 1000000 && ' 💰'}
                </td>
                <td className={`execution ${flow.executionType}`}>
                  {flow.executionType === 'sweep' && '🧹'}
                  {flow.executionType === 'block' && '📦'}
                  {flow.executionType}
                </td>
                <td className={`aggressor ${flow.aggressor}`}>
                  {flow.aggressor === 'buyer' && '🟢'}
                  {flow.aggressor === 'seller' && '🔴'}
                  {flow.aggressor === 'unknown' && '⚪'}
                </td>
                <td className="greeks">
                  <span title={`Δ:${flow.greeks.delta} Γ:${flow.greeks.gamma} Θ:${flow.greeks.theta} V:${flow.greeks.vega}`}>
                    Δ:{flow.greeks.delta.toFixed(2)}
                  </span>
                </td>
                <td className="score">
                  <div className={`score-badge score-${flow.unusualScore}`}>
                    {flow.unusualScore}/10
                    {flow.unusualScore >= 8 && ' 🔥'}
                    {flow.unusualScore >= 6 && flow.unusualScore < 8 && ' ⚡'}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        
        {filteredFlows.length === 0 && (
          <div className="no-data">
            No options flow matching your filters
          </div>
        )}
      </div>

      <div className="flow-stats">
        <div className="stat">
          <span className="stat-label">Total Flow:</span>
          <span className="stat-value">{filteredFlows.length}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Call Volume:</span>
          <span className="stat-value">
            {formatNumber(
              filteredFlows
                .filter(f => f.type === 'call')
                .reduce((sum, f) => sum + f.volume, 0)
            )}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">Put Volume:</span>
          <span className="stat-value">
            {formatNumber(
              filteredFlows
                .filter(f => f.type === 'put')
                .reduce((sum, f) => sum + f.volume, 0)
            )}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">Total Premium:</span>
          <span className="stat-value">
            ${formatNumber(
              filteredFlows.reduce((sum, f) => sum + f.premiumPaid, 0)
            )}
          </span>
        </div>
      </div>
    </div>
  );

  function handleFlowClick(flow: FlowItem) {
    // Show detailed modal with full context
    console.log('Flow details:', flow);
    // In production, this would open a modal with:
    // - Full greeks display
    // - Stock price at time of trade
    // - Related news/events
    // - Historical success rate of similar patterns
    // - Suggested follow trades
  }
};

export default OptionsFlow;