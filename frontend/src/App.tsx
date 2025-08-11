import React, { useState, useEffect } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { AuthWrapper, useTier } from './components/AuthWrapper';
import StockChart from './components/StockChart';
import OptionsFlow from './components/OptionsFlow';
import UnusualActivity from './components/UnusualActivity';
import SubscriptionManager from './components/SubscriptionManager';
import { stockAPI, StockData } from './services/api';
import './App.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 60000,
    },
  },
});

function StockDashboard() {
  const [selectedSymbol, setSelectedSymbol] = useState('AAPL');
  const [searchQuery, setSearchQuery] = useState('');
  const [chartPeriod, setChartPeriod] = useState('1mo');
  const [chartType, setChartType] = useState<'line' | 'area'>('area');
  const [activeTab, setActiveTab] = useState<'overview' | 'flow' | 'unusual' | 'subscription'>('overview');
  
  const { tier, user, apiUsage } = useTier();

  const { data: stockData, isLoading: stockLoading, error: stockError } = useQuery({
    queryKey: ['stock', selectedSymbol],
    queryFn: async () => {
      if (user) {
        await stockAPI.trackUsage(user.id, 'stock_data');
      }
      return stockAPI.getStock(selectedSymbol);
    },
    enabled: !!selectedSymbol,
  });

  const { data: trendingStocks, isLoading: trendingLoading } = useQuery({
    queryKey: ['trending'],
    queryFn: stockAPI.getTrending,
  });

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      setSelectedSymbol(searchQuery.toUpperCase());
      setSearchQuery('');
    }
  };

  const formatNumber = (num: number) => {
    if (num >= 1e12) return `$${(num / 1e12).toFixed(2)}T`;
    if (num >= 1e9) return `$${(num / 1e9).toFixed(2)}B`;
    if (num >= 1e6) return `$${(num / 1e6).toFixed(2)}M`;
    return `$${num.toFixed(2)}`;
  };

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-left">
          <h1>🧠 StockSense AI</h1>
          <p>Advanced Options Flow Analysis & Unusual Activity Detection</p>
        </div>
        <div className="header-right">
          <div className="tier-info">
            <span className={`tier-badge tier-${tier}`}>
              {tier.charAt(0).toUpperCase() + tier.slice(1)}
            </span>
            {tier === 'free' && apiUsage.callsRemaining < 20 && (
              <span className="usage-warning">
                {apiUsage.callsRemaining} calls left today
              </span>
            )}
          </div>
          <div className="user-info">
            {user?.email}
            <button 
              onClick={() => setActiveTab('subscription')}
              className="subscription-btn"
            >
              ⚙️
            </button>
          </div>
        </div>
      </header>

      <nav className="main-nav">
        <button 
          className={`nav-tab ${activeTab === 'overview' ? 'active' : ''}`}
          onClick={() => setActiveTab('overview')}
        >
          📊 Overview
        </button>
        <button 
          className={`nav-tab ${activeTab === 'flow' ? 'active' : ''} ${tier === 'free' ? 'premium-feature' : ''}`}
          onClick={() => setActiveTab('flow')}
          disabled={tier === 'free'}
        >
          🌊 Options Flow {tier === 'free' && '(Pro)'}
        </button>
        <button 
          className={`nav-tab ${activeTab === 'unusual' ? 'active' : ''}`}
          onClick={() => setActiveTab('unusual')}
        >
          🎯 Unusual Activity
        </button>
        <button 
          className={`nav-tab ${activeTab === 'subscription' ? 'active' : ''}`}
          onClick={() => setActiveTab('subscription')}
        >
          💎 Subscription
        </button>
      </nav>

      <div className="container">
        {/* Symbol Search - Show on all tabs except subscription */}
        {activeTab !== 'subscription' && (
          <div className="search-section">
            <form onSubmit={handleSearch} className="search-form">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Enter stock symbol (e.g., AAPL, GOOGL)"
                className="search-input"
              />
              <button type="submit" className="search-button">
                Search
              </button>
            </form>
          </div>
        )}

        {/* Tab Content */}
        {activeTab === 'overview' && (
          <>
            {stockLoading && (
              <div className="loading">
                <div className="spinner"></div>
                <p>Loading stock data...</p>
              </div>
            )}

            {stockError && (
              <div className="error">
                <p>Error loading stock data. Please try again.</p>
              </div>
            )}

            {stockData && (
              <div className="stock-info">
                <div className="stock-header">
                  <h2>{stockData.symbol}</h2>
                  <h3>{stockData.name}</h3>
                </div>
                
                <div className="stock-price">
                  <span className="price">${stockData.price.toFixed(2)}</span>
                  <span className={`change ${stockData.change >= 0 ? 'positive' : 'negative'}`}>
                    {stockData.change >= 0 ? '+' : ''}{stockData.change.toFixed(2)} 
                    ({stockData.changePercent.toFixed(2)}%)
                  </span>
                </div>

                <div className="stock-details">
                  <div className="detail-item">
                    <span className="label">Market Cap</span>
                    <span className="value">{formatNumber(stockData.marketCap)}</span>
                  </div>
                  <div className="detail-item">
                    <span className="label">Volume</span>
                    <span className="value">{stockData.volume.toLocaleString()}</span>
                  </div>
                  <div className="detail-item">
                    <span className="label">Day Range</span>
                    <span className="value">
                      ${stockData.dayLow.toFixed(2)} - ${stockData.dayHigh.toFixed(2)}
                    </span>
                  </div>
                  <div className="detail-item">
                    <span className="label">52W Range</span>
                    <span className="value">
                      ${stockData.weekLow52.toFixed(2)} - ${stockData.weekHigh52.toFixed(2)}
                    </span>
                  </div>
                  {stockData.pe && (
                    <div className="detail-item">
                      <span className="label">P/E Ratio</span>
                      <span className="value">{stockData.pe.toFixed(2)}</span>
                    </div>
                  )}
                  {stockData.eps && (
                    <div className="detail-item">
                      <span className="label">EPS</span>
                      <span className="value">${stockData.eps.toFixed(2)}</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="chart-controls">
              <div className="period-buttons">
                {['1d', '1w', '1mo', '3mo', '1y'].map((period) => (
                  <button
                    key={period}
                    className={`period-button ${chartPeriod === period ? 'active' : ''}`}
                    onClick={() => setChartPeriod(period)}
                  >
                    {period.toUpperCase()}
                  </button>
                ))}
              </div>
              <div className="chart-type-buttons">
                <button
                  className={`chart-type-button ${chartType === 'area' ? 'active' : ''}`}
                  onClick={() => setChartType('area')}
                >
                  Area
                </button>
                <button
                  className={`chart-type-button ${chartType === 'line' ? 'active' : ''}`}
                  onClick={() => setChartType('line')}
                >
                  Line
                </button>
              </div>
            </div>

            {selectedSymbol && (
              <StockChart 
                symbol={selectedSymbol} 
                period={chartPeriod}
                chartType={chartType}
              />
            )}

            <div className="trending-section">
              <h2>📊 Trending Stocks</h2>
              {trendingLoading ? (
                <div className="loading">Loading trending stocks...</div>
              ) : (
                <div className="trending-stocks">
                  {trendingStocks?.map((stock) => (
                    <div
                      key={stock.symbol}
                      className="trending-stock"
                      onClick={() => setSelectedSymbol(stock.symbol)}
                    >
                      <div className="trending-symbol">{stock.symbol}</div>
                      <div className="trending-price">${stock.price.toFixed(2)}</div>
                      <div className={`trending-change ${stock.change >= 0 ? 'positive' : 'negative'}`}>
                        {stock.changePercent.toFixed(2)}%
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'flow' && stockData && (
          <OptionsFlow 
            symbol={selectedSymbol}
            currentPrice={stockData.price}
          />
        )}

        {activeTab === 'unusual' && stockData && (
          <UnusualActivity 
            symbol={selectedSymbol}
            currentPrice={stockData.price}
          />
        )}

        {activeTab === 'subscription' && (
          <SubscriptionManager />
        )}

        {/* Upgrade prompts for free users */}
        {tier === 'free' && activeTab === 'flow' && (
          <div className="upgrade-required">
            <h2>🌊 Real-Time Options Flow</h2>
            <p>Real-time options flow tracking is available for Pro and Premium subscribers.</p>
            <button 
              onClick={() => setActiveTab('subscription')}
              className="upgrade-btn"
            >
              Upgrade to Pro
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthWrapper>
        <StockDashboard />
      </AuthWrapper>
    </QueryClientProvider>
  );
}

export default App;