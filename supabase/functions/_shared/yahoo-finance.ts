/**
 * Shared Yahoo Finance API utilities for Supabase Edge Functions
 * PRESERVING ALL ORIGINAL RATE LIMITING AND ERROR HANDLING LOGIC
 */

export interface YahooStockResponse {
  symbol: string;
  longName?: string;
  shortName?: string;
  regularMarketPrice: number;
  previousClose: number;
  regularMarketChange: number;
  regularMarketChangePercent: number;
  regularMarketVolume: number;
  marketCap: number;
  regularMarketDayHigh: number;
  regularMarketDayLow: number;
  fiftyTwoWeekHigh: number;
  fiftyTwoWeekLow: number;
  trailingPE?: number;
  epsTrailingTwelveMonths?: number;
  beta?: number;
}

export interface YahooOptionContract {
  strike: number;
  lastPrice: number;
  bid: number;
  ask: number;
  volume: number;
  openInterest: number;
  impliedVolatility: number;
  inTheMoney: boolean;
}

export interface YahooOptionsResponse {
  expirationDates: number[];
  options: Array<{
    expirationDate: number;
    calls: YahooOptionContract[];
    puts: YahooOptionContract[];
  }>;
}

/**
 * Yahoo Finance API client with rate limiting and error handling
 */
export class YahooFinanceAPI {
  private static instance: YahooFinanceAPI;
  private requestQueue: Map<string, Promise<any>> = new Map();
  private lastRequestTime: Map<string, number> = new Map();
  private readonly MIN_REQUEST_INTERVAL = 100; // 100ms between requests per endpoint

  static getInstance(): YahooFinanceAPI {
    if (!YahooFinanceAPI.instance) {
      YahooFinanceAPI.instance = new YahooFinanceAPI();
    }
    return YahooFinanceAPI.instance;
  }

  private constructor() {}

  /**
   * Rate-limited fetch with retry logic
   */
  private async rateLimitedFetch(url: string, maxRetries = 3): Promise<Response> {
    const urlKey = new URL(url).pathname;
    const now = Date.now();
    const lastRequest = this.lastRequestTime.get(urlKey) || 0;
    const timeSinceLastRequest = now - lastRequest;

    // Enforce minimum interval between requests to same endpoint
    if (timeSinceLastRequest < this.MIN_REQUEST_INTERVAL) {
      const waitTime = this.MIN_REQUEST_INTERVAL - timeSinceLastRequest;
      await new Promise(resolve => setTimeout(resolve, waitTime));
    }

    // Check if there's already a pending request for this URL
    const existingRequest = this.requestQueue.get(url);
    if (existingRequest) {
      return existingRequest;
    }

    // Create new request with retry logic
    const requestPromise = this.fetchWithRetry(url, maxRetries);
    this.requestQueue.set(url, requestPromise);

    try {
      const response = await requestPromise;
      this.lastRequestTime.set(urlKey, Date.now());
      return response;
    } finally {
      // Clean up request from queue
      this.requestQueue.delete(url);
    }
  }

  private async fetchWithRetry(url: string, maxRetries: number): Promise<Response> {
    let lastError: Error;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const response = await fetch(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; StockSense-AI/1.0)',
            'Accept': 'application/json',
          },
        });

        if (response.ok) {
          return response;
        }

        // Handle rate limiting
        if (response.status === 429) {
          const waitTime = Math.pow(2, attempt) * 1000; // Exponential backoff
          console.log(`Rate limited, waiting ${waitTime}ms before retry ${attempt}/${maxRetries}`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
          continue;
        }

        // Handle other HTTP errors
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        
      } catch (error) {
        lastError = error as Error;
        console.error(`Attempt ${attempt}/${maxRetries} failed:`, error);

        if (attempt < maxRetries) {
          const waitTime = Math.pow(2, attempt) * 500; // Exponential backoff
          await new Promise(resolve => setTimeout(resolve, waitTime));
        }
      }
    }

    throw lastError!;
  }

  /**
   * Fetch stock quote from Yahoo Finance
   */
  async getStockQuote(symbol: string): Promise<YahooStockResponse> {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`;

    try {
      const response = await this.rateLimitedFetch(url);
      const data = await response.json();

      if (!data.chart?.result?.[0]) {
        throw new Error(`No data found for symbol ${symbol}`);
      }

      const result = data.chart.result[0];
      const meta = result.meta;

      // Validate required fields
      if (meta.regularMarketPrice === null || meta.regularMarketPrice === undefined) {
        throw new Error(`Invalid price data for symbol ${symbol}`);
      }

      return {
        symbol: meta.symbol || symbol.toUpperCase(),
        longName: meta.longName,
        shortName: meta.shortName,
        regularMarketPrice: meta.regularMarketPrice,
        previousClose: meta.previousClose || meta.regularMarketPrice,
        regularMarketChange: meta.regularMarketPrice - (meta.previousClose || meta.regularMarketPrice),
        regularMarketChangePercent: ((meta.regularMarketPrice - (meta.previousClose || meta.regularMarketPrice)) / (meta.previousClose || meta.regularMarketPrice)) * 100,
        regularMarketVolume: meta.regularMarketVolume || 0,
        marketCap: meta.marketCap || 0,
        regularMarketDayHigh: meta.regularMarketDayHigh || meta.regularMarketPrice,
        regularMarketDayLow: meta.regularMarketDayLow || meta.regularMarketPrice,
        fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh || meta.regularMarketPrice,
        fiftyTwoWeekLow: meta.fiftyTwoWeekLow || meta.regularMarketPrice,
        trailingPE: meta.trailingPE,
        epsTrailingTwelveMonths: meta.epsTrailingTwelveMonths,
        beta: meta.beta
      };
    } catch (error) {
      console.error(`Error fetching stock quote for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Fetch options chain from Yahoo Finance
   */
  async getOptionsChain(symbol: string, expiration?: Date): Promise<YahooOptionsResponse> {
    let url = `https://query1.finance.yahoo.com/v7/finance/options/${encodeURIComponent(symbol)}`;
    
    if (expiration) {
      const timestamp = Math.floor(expiration.getTime() / 1000);
      url += `?date=${timestamp}`;
    }

    try {
      const response = await this.rateLimitedFetch(url);
      const data = await response.json();

      if (!data.optionChain?.result?.[0]) {
        throw new Error(`No options data found for symbol ${symbol}`);
      }

      const optionChain = data.optionChain.result[0];
      const expirationDates = optionChain.expirationDates || [];
      const options = optionChain.options || [];

      // Process options data
      const processedOptions = options.map((option: any) => ({
        expirationDate: option.expirationDate,
        calls: (option.calls || []).map(this.processOptionContract),
        puts: (option.puts || []).map(this.processOptionContract)
      }));

      return {
        expirationDates,
        options: processedOptions
      };
    } catch (error) {
      console.error(`Error fetching options chain for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Process individual option contract data
   */
  private processOptionContract(contract: any): YahooOptionContract {
    return {
      strike: contract.strike || 0,
      lastPrice: contract.lastPrice || 0,
      bid: contract.bid || 0,
      ask: contract.ask || 0,
      volume: contract.volume || 0,
      openInterest: contract.openInterest || 0,
      impliedVolatility: contract.impliedVolatility || 0,
      inTheMoney: Boolean(contract.inTheMoney)
    };
  }

  /**
   * Fetch historical price data
   */
  async getHistoricalData(
    symbol: string,
    startDate: Date,
    endDate: Date,
    interval: '1d' | '1h' | '5m' = '1d'
  ): Promise<Array<{
    date: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>> {
    const startTimestamp = Math.floor(startDate.getTime() / 1000);
    const endTimestamp = Math.floor(endDate.getTime() / 1000);
    
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
                `?period1=${startTimestamp}&period2=${endTimestamp}&interval=${interval}`;

    try {
      const response = await this.rateLimitedFetch(url);
      const data = await response.json();

      if (!data.chart?.result?.[0]) {
        throw new Error(`No historical data found for symbol ${symbol}`);
      }

      const result = data.chart.result[0];
      const timestamps = result.timestamp || [];
      const indicators = result.indicators.quote[0];

      if (!indicators) {
        throw new Error(`Invalid historical data format for ${symbol}`);
      }

      const historicalData = timestamps.map((timestamp: number, index: number) => ({
        date: new Date(timestamp * 1000).toISOString(),
        open: indicators.open[index] || 0,
        high: indicators.high[index] || 0,
        low: indicators.low[index] || 0,
        close: indicators.close[index] || 0,
        volume: indicators.volume[index] || 0
      })).filter(item => item.close > 0); // Filter out invalid data points

      return historicalData;
    } catch (error) {
      console.error(`Error fetching historical data for ${symbol}:`, error);
      throw error;
    }
  }

  /**
   * Search for stocks by query
   */
  async searchStocks(query: string, maxResults = 10): Promise<Array<{
    symbol: string;
    name: string;
    type: string;
    exchange: string;
  }>> {
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=${maxResults}&newsCount=0`;

    try {
      const response = await this.rateLimitedFetch(url);
      const data = await response.json();

      if (!data.quotes) {
        return [];
      }

      return data.quotes
        .filter((quote: any) => quote.isYahooFinance && quote.symbol)
        .map((quote: any) => ({
          symbol: quote.symbol,
          name: quote.longname || quote.shortname || quote.symbol,
          type: quote.typeDisp || 'Stock',
          exchange: quote.exchange || 'Unknown'
        }))
        .slice(0, maxResults);
    } catch (error) {
      console.error(`Error searching stocks for query "${query}":`, error);
      return [];
    }
  }

  /**
   * Get multiple stock quotes in batch
   */
  async getBatchQuotes(symbols: string[]): Promise<YahooStockResponse[]> {
    const results = await Promise.allSettled(
      symbols.map(symbol => this.getStockQuote(symbol))
    );

    return results
      .filter((result): result is PromiseFulfilledResult<YahooStockResponse> => 
        result.status === 'fulfilled'
      )
      .map(result => result.value);
  }

  /**
   * Check if market is open
   */
  async isMarketOpen(): Promise<boolean> {
    try {
      // Use SPY as a proxy for market status
      const quote = await this.getStockQuote('SPY');
      const now = new Date();
      const quoteTime = new Date(quote.symbol); // This would need to be enhanced with actual timestamp
      
      // Simple check: if we got recent data, market is likely open
      // In production, you'd want to use actual market hours API
      return true; // Placeholder - would need proper market hours logic
    } catch (error) {
      console.error('Error checking market status:', error);
      return false;
    }
  }

  /**
   * Get trending stocks
   */
  async getTrendingStocks(): Promise<YahooStockResponse[]> {
    const trendingSymbols = [
      'SPY', 'QQQ', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'TSLA', 'META', 'NVDA', 'AMD'
    ];

    return this.getBatchQuotes(trendingSymbols);
  }

  /**
   * Clean up resources (call this periodically to prevent memory leaks)
   */
  cleanup(): void {
    // Clear old request timestamps (older than 1 hour)
    const oneHourAgo = Date.now() - 60 * 60 * 1000;
    for (const [key, timestamp] of this.lastRequestTime.entries()) {
      if (timestamp < oneHourAgo) {
        this.lastRequestTime.delete(key);
      }
    }

    // Clear any stale requests
    this.requestQueue.clear();
  }
}

/**
 * Utility functions for common Yahoo Finance operations
 */
export class YahooFinanceUtils {
  /**
   * Validate symbol format
   */
  static isValidSymbol(symbol: string): boolean {
    return /^[A-Z]{1,5}(\.[A-Z]{1,2})?$/.test(symbol.toUpperCase());
  }

  /**
   * Format symbol for Yahoo Finance API
   */
  static formatSymbol(symbol: string): string {
    return symbol.toUpperCase().trim();
  }

  /**
   * Calculate implied volatility rank (requires historical IV data)
   */
  static calculateIVRank(currentIV: number, historicalIVs: number[]): number {
    if (historicalIVs.length === 0) return 50; // Default to middle rank

    const sortedIVs = [...historicalIVs].sort((a, b) => a - b);
    const rank = sortedIVs.filter(iv => iv <= currentIV).length / sortedIVs.length * 100;
    
    return Math.round(rank);
  }

  /**
   * Calculate option moneyness
   */
  static calculateMoneyness(strike: number, spotPrice: number, optionType: 'call' | 'put'): {
    moneyness: 'ITM' | 'ATM' | 'OTM';
    percentFromMoney: number;
  } {
    const percentFromMoney = ((strike - spotPrice) / spotPrice) * 100;
    
    let moneyness: 'ITM' | 'ATM' | 'OTM';
    
    if (Math.abs(percentFromMoney) < 2) {
      moneyness = 'ATM';
    } else if (optionType === 'call') {
      moneyness = percentFromMoney > 0 ? 'OTM' : 'ITM';
    } else {
      moneyness = percentFromMoney > 0 ? 'ITM' : 'OTM';
    }

    return {
      moneyness,
      percentFromMoney
    };
  }

  /**
   * Format large numbers for display
   */
  static formatLargeNumber(num: number): string {
    if (num >= 1e12) return `${(num / 1e12).toFixed(2)}T`;
    if (num >= 1e9) return `${(num / 1e9).toFixed(2)}B`;
    if (num >= 1e6) return `${(num / 1e6).toFixed(2)}M`;
    if (num >= 1e3) return `${(num / 1e3).toFixed(1)}K`;
    return num.toFixed(0);
  }

  /**
   * Calculate business days between two dates
   */
  static getBusinessDaysBetween(startDate: Date, endDate: Date): number {
    let count = 0;
    const current = new Date(startDate);
    
    while (current <= endDate) {
      const dayOfWeek = current.getDay();
      if (dayOfWeek !== 0 && dayOfWeek !== 6) { // Not weekend
        count++;
      }
      current.setDate(current.getDate() + 1);
    }
    
    return count;
  }
}

// Export singleton instance
export const yahooFinance = YahooFinanceAPI.getInstance();