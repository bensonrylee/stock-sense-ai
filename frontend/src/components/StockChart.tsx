import React, { useEffect, useState } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  Area,
  AreaChart
} from 'recharts';
import { stockAPI, HistoricalData } from '../services/api';

interface StockChartProps {
  symbol: string;
  period?: string;
  chartType?: 'line' | 'area';
}

export const StockChart: React.FC<StockChartProps> = ({ 
  symbol, 
  period = '1mo',
  chartType = 'area'
}) => {
  const [data, setData] = useState<HistoricalData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        setError(null);
        const historicalData = await stockAPI.getHistoricalData(symbol, period);
        
        const formattedData = historicalData.map(item => ({
          ...item,
          date: new Date(item.date).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric'
          })
        }));
        
        setData(formattedData);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to fetch data');
        console.error('Error fetching historical data:', err);
      } finally {
        setLoading(false);
      }
    };

    if (symbol) {
      fetchData();
    }
  }, [symbol, period]);

  if (loading) {
    return (
      <div className="chart-container loading">
        <div className="spinner"></div>
        <p>Loading chart data...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="chart-container error">
        <p>Error loading chart: {error}</p>
      </div>
    );
  }

  if (!data.length) {
    return (
      <div className="chart-container empty">
        <p>No data available</p>
      </div>
    );
  }

  const formatPrice = (value: number) => `$${value.toFixed(2)}`;
  const formatVolume = (value: number) => {
    if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
    if (value >= 1000) return `${(value / 1000).toFixed(1)}K`;
    return value.toString();
  };

  return (
    <div className="chart-container">
      <ResponsiveContainer width="100%" height={400}>
        {chartType === 'area' ? (
          <AreaChart data={data} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="colorPrice" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#8884d8" stopOpacity={0.8}/>
                <stop offset="95%" stopColor="#8884d8" stopOpacity={0}/>
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
            <XAxis 
              dataKey="date" 
              stroke="#666"
              tick={{ fontSize: 12 }}
            />
            <YAxis 
              stroke="#666"
              tick={{ fontSize: 12 }}
              tickFormatter={formatPrice}
              domain={['dataMin - 5', 'dataMax + 5']}
            />
            <Tooltip 
              formatter={(value: number) => formatPrice(value)}
              labelStyle={{ color: '#666' }}
              contentStyle={{ 
                backgroundColor: 'rgba(255, 255, 255, 0.95)',
                border: '1px solid #e0e0e0',
                borderRadius: '4px'
              }}
            />
            <Area
              type="monotone"
              dataKey="close"
              stroke="#8884d8"
              fillOpacity={1}
              fill="url(#colorPrice)"
              strokeWidth={2}
              name="Close Price"
            />
          </AreaChart>
        ) : (
          <LineChart data={data} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
            <XAxis 
              dataKey="date" 
              stroke="#666"
              tick={{ fontSize: 12 }}
            />
            <YAxis 
              stroke="#666"
              tick={{ fontSize: 12 }}
              tickFormatter={formatPrice}
              domain={['dataMin - 5', 'dataMax + 5']}
            />
            <Tooltip 
              formatter={(value: number) => formatPrice(value)}
              labelStyle={{ color: '#666' }}
              contentStyle={{ 
                backgroundColor: 'rgba(255, 255, 255, 0.95)',
                border: '1px solid #e0e0e0',
                borderRadius: '4px'
              }}
            />
            <Legend />
            <Line 
              type="monotone" 
              dataKey="close" 
              stroke="#8884d8" 
              strokeWidth={2}
              dot={false}
              name="Close Price"
            />
            <Line 
              type="monotone" 
              dataKey="high" 
              stroke="#82ca9d" 
              strokeWidth={1}
              dot={false}
              strokeDasharray="5 5"
              name="High"
            />
            <Line 
              type="monotone" 
              dataKey="low" 
              stroke="#ff7c7c" 
              strokeWidth={1}
              dot={false}
              strokeDasharray="5 5"
              name="Low"
            />
          </LineChart>
        )}
      </ResponsiveContainer>
      
      <ResponsiveContainer width="100%" height={100}>
        <AreaChart data={data} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
          <XAxis dataKey="date" hide />
          <YAxis hide tickFormatter={formatVolume} />
          <Tooltip 
            formatter={(value: number) => formatVolume(value)}
            labelStyle={{ color: '#666' }}
          />
          <Area
            type="monotone"
            dataKey="volume"
            stroke="#ffc658"
            fill="#ffc658"
            fillOpacity={0.6}
            name="Volume"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
};

export default StockChart;