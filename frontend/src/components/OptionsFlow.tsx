import React, { useState, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { stockAPI } from '../services/api';
import io, { Socket } from 'socket.io-client';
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
  const socketRef = useRef<Socket | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);

  // Fetch initial flow data
  const { data: flowData, isLoading, refetch } = useQuery({
    queryKey: ['optionsFlow', symbol],
    queryFn: async () => {
      const response = await stockAPI.get(`/api/options/${symbol}/flow`);
      return response.data;
    },
    refetchInterval: 30000, // Refetch every 30 seconds
    enabled: !!symbol
  });

  // Setup WebSocket connection
  useEffect(() => {
    if (!symbol) return;

    const socket = io(import.meta.env.VITE_API_URL || 'http://localhost:3001', {
      transports: ['websocket'],
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1000
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      console.log('WebSocket connected for options flow');
      setIsConnected(true);
      
      // Join symbol-specific room
      socket.emit('subscribe-options', { 
        symbol,
        type: 'flow'
      });
    });

    socket.on('disconnect', () => {
      console.log('WebSocket disconnected');
      setIsConnected(false);
    });

    // Listen for new options flow
    socket.on('options-flow', (data: any) => {
      if (data.symbol === symbol) {
        const newFlow: FlowItem = {
          timestamp: data.timestamp,
          strike: data.strike,
          type: data.type,
          expiration: data.expiration,
          volume: data.volume,
          openInterest: data.openInterest,
          volumeOIRatio: data.volumeOIRatio,
          premiumPaid: data.premiumPaid,
          executionType: data.executionType,
          aggressor: data.aggressor,
          unusualScore: data.unusualScore,
          bid: data.bid,
          ask: data.ask,
          last: data.last,
          greeks: data.greeks
        };
        
        setFlows(prev => [newFlow, ...prev].slice(0, 100)); // Keep last 100
      }
    });

    // Listen for unusual activity alerts
    socket.on('unusual-activity', (data: any) => {
      if (data.symbol === symbol && data.score >= 7) {
        // Show notification for high-scoring unusual activity
        showNotification(data);
      }
    });

    // Listen for pattern detection
    socket.on('pattern-detected', (data: any) => {
      if (data.symbol === symbol) {
        setPatterns(prev => [data.pattern, ...prev].slice(0, 10));
      }
    });

    return () => {
      socket.emit('unsubscribe-options', { symbol });
      socket.disconnect();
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