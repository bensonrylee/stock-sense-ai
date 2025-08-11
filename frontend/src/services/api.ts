import { supabase } from './supabase';
import type { RealtimeChannel } from '@supabase/supabase-js';

export interface StockData {
  symbol: string;
  name: string;
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
  volume: number;
  marketCap: number;
  dayHigh: number;
  dayLow: number;
  weekHigh52: number;
  weekLow52: number;
  pe: number | null;
  eps: number | null;
  beta: number | null;
  timestamp: string;
}

export interface HistoricalData {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export const stockAPI = {
  /**
   * Get stock data for a symbol using Supabase Edge Function
   */
  getStock: async (symbol: string): Promise<StockData> => {
    console.log(`Fetching stock data for ${symbol}`);
    
    const { data, error } = await supabase.functions.invoke('stock-data', {
      body: { symbol }
    });

    if (error) {
      console.error('Error fetching stock data:', error);
      throw error;
    }

    // Transform the response to match our interface
    const stockInfo = data?.stockInfo || {};
    return {
      symbol: stockInfo.symbol || symbol,
      name: stockInfo.shortName || symbol,
      price: stockInfo.regularMarketPrice || 0,
      previousClose: stockInfo.regularMarketPreviousClose || 0,
      change: stockInfo.regularMarketChange || 0,
      changePercent: stockInfo.regularMarketChangePercent || 0,
      volume: stockInfo.regularMarketVolume || 0,
      marketCap: stockInfo.marketCap || 0,
      dayHigh: stockInfo.regularMarketDayHigh || 0,
      dayLow: stockInfo.regularMarketDayLow || 0,
      weekHigh52: stockInfo.fiftyTwoWeekHigh || 0,
      weekLow52: stockInfo.fiftyTwoWeekLow || 0,
      pe: stockInfo.trailingPE || null,
      eps: stockInfo.trailingEps || null,
      beta: stockInfo.beta || null,
      timestamp: new Date().toISOString()
    };
  },

  /**
   * Get historical price data for a symbol
   */
  getHistoricalData: async (symbol: string, period: string = '1mo'): Promise<HistoricalData[]> => {
    console.log(`Fetching historical data for ${symbol}, period: ${period}`);
    
    const { data, error } = await supabase.functions.invoke('stock-data', {
      body: { 
        symbol,
        action: 'history',
        period 
      }
    });

    if (error) {
      console.error('Error fetching historical data:', error);
      throw error;
    }

    return data?.historicalData || [];
  },

  /**
   * Get options analysis for a symbol
   */
  getOptionsAnalysis: async (symbol: string) => {
    console.log(`Fetching options analysis for ${symbol}`);
    
    const { data, error } = await supabase.functions.invoke('options-analysis', {
      body: { symbol }
    });

    if (error) {
      console.error('Error fetching options analysis:', error);
      throw error;
    }

    return data;
  },

  /**
   * Search for stocks
   */
  searchStocks: async (query: string) => {
    console.log(`Searching stocks for query: ${query}`);
    
    const { data, error } = await supabase.functions.invoke('stock-data', {
      body: { 
        action: 'search',
        query 
      }
    });

    if (error) {
      console.error('Error searching stocks:', error);
      throw error;
    }

    return data?.searchResults || [];
  },

  /**
   * Get trending stocks from market scanner
   */
  getTrending: async (): Promise<StockData[]> => {
    console.log('Fetching trending stocks');
    
    const { data, error } = await supabase.functions.invoke('market-scanner', {
      body: { 
        action: 'trending',
        limit: 10 
      }
    });

    if (error) {
      console.error('Error fetching trending stocks:', error);
      throw error;
    }

    return data?.trending?.map((item: any) => ({
      symbol: item.symbol,
      name: item.name || item.symbol,
      price: item.price || 0,
      previousClose: item.previousClose || 0,
      change: item.change || 0,
      changePercent: item.changePercent || 0,
      volume: item.volume || 0,
      marketCap: item.marketCap || 0,
      dayHigh: item.dayHigh || 0,
      dayLow: item.dayLow || 0,
      weekHigh52: item.weekHigh52 || 0,
      weekLow52: item.weekLow52 || 0,
      pe: item.pe || null,
      eps: item.eps || null,
      beta: item.beta || null,
      timestamp: new Date().toISOString()
    })) || [];
  },

  /**
   * Subscribe to real-time options flow for a symbol
   */
  subscribeToFlow: (symbol: string, callback: (payload: any) => void): RealtimeChannel => {
    console.log(`Subscribing to options flow for ${symbol}`);
    
    return supabase
      .channel(`options-flow-${symbol}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'options_flow',
          filter: `symbol=eq.${symbol}`
        },
        callback
      )
      .subscribe();
  },

  /**
   * Subscribe to unusual activity alerts for a symbol
   */
  subscribeToUnusualActivity: (symbol: string, callback: (payload: any) => void): RealtimeChannel => {
    console.log(`Subscribing to unusual activity for ${symbol}`);
    
    return supabase
      .channel(`unusual-activity-${symbol}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'unusual_activity',
          filter: `symbol=eq.${symbol}`
        },
        callback
      )
      .subscribe();
  },

  /**
   * Subscribe to market-wide unusual activity (for premium users)
   */
  subscribeToMarketActivity: (callback: (payload: any) => void): RealtimeChannel => {
    console.log('Subscribing to market-wide unusual activity');
    
    return supabase
      .channel('market-unusual-activity')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'unusual_activity',
          filter: 'unusual_score=gte.7'
        },
        callback
      )
      .subscribe();
  },

  /**
   * Unsubscribe from a realtime channel
   */
  unsubscribe: (channel: RealtimeChannel) => {
    console.log('Unsubscribing from channel');
    supabase.removeChannel(channel);
  },

  /**
   * Track API usage for the current user
   */
  trackUsage: async (userId: string, callType: string = 'api') => {
    try {
      const today = new Date().toISOString().split('T')[0];
      
      // Upsert usage record
      const { error } = await supabase
        .from('user_usage')
        .upsert({
          user_id: userId,
          date: today,
          api_calls: 1
        }, {
          onConflict: 'user_id,date',
          count: 'exact'
        });

      if (error) {
        console.error('Error tracking usage:', error);
      }
    } catch (error) {
      console.error('Error in trackUsage:', error);
    }
  }
};

export default stockAPI;