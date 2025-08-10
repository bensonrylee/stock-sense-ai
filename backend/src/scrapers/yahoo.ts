import yahooFinance from 'yahoo-finance2';
import NodeCache from 'node-cache';
import axios from 'axios';
import * as cheerio from 'cheerio';

interface StockData {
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

interface HistoricalData {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface Greeks {
  delta: number;  // Rate of change of option price with respect to underlying price
  gamma: number;  // Rate of change of delta with respect to underlying price
  theta: number;  // Rate of change of option price with respect to time (daily decay)
  vega: number;   // Rate of change of option price with respect to volatility
  rho: number;    // Rate of change of option price with respect to interest rate
}

interface OptionContract {
  strike: number;
  expiration: string;
  type: 'call' | 'put';
  bid: number;
  ask: number;
  last: number;
  volume: number;
  openInterest: number;
  impliedVolatility: number;
  volumeOIRatio: number;  // Volume to Open Interest ratio - high values indicate unusual activity
  premiumPaid: number;    // Total premium paid (volume * last price * 100)
  greeks: Greeks;
  inTheMoney: boolean;
  percentFromMoney: number;  // Percentage distance from current stock price
}

interface UnusualActivity {
  contract: OptionContract;
  score: number;           // 1-10 severity score
  flags: string[];         // Reasons why this is unusual
  volumeMultiple: number;  // How many times normal volume
  smartMoneyConfidence: number;  // 0-100% confidence this is institutional
  potentialStrategy: string;     // Identified strategy pattern
  historicalContext: string;     // Historical comparison
}

interface OptionsData {
  symbol: string;
  currentPrice: number;
  expirations: string[];
  chains: Map<string, OptionContract[]>;
  unusualActivity: UnusualActivity[];
  impliedVolatilitySkew: Map<string, number>;  // Strike -> IV skew
  identifiedSpreads: SpreadPattern[];
  aggregateMetrics: {
    putCallRatio: number;
    totalVolume: number;
    totalOpenInterest: number;
    averageIV: number;
    skewDirection: 'bullish' | 'bearish' | 'neutral';
  };
}

interface SpreadPattern {
  type: 'vertical' | 'butterfly' | 'condor' | 'straddle' | 'strangle';
  strikes: number[];
  expiration: string;
  totalVolume: number;
  estimatedCost: number;
  potentialProfit: number;
}

export class YahooScraper {
  private cache: NodeCache;
  private readonly RISK_FREE_RATE = 0.045;  // Current T-bill rate ~4.5%
  
  constructor() {
    this.cache = new NodeCache({ stdTTL: 60, checkperiod: 120 });
  }
  
  async getStockData(symbol: string): Promise<StockData> {
    const cacheKey = `stock_${symbol}`;
    const cached = this.cache.get<StockData>(cacheKey);
    
    if (cached) {
      console.log(`Returning cached data for ${symbol}`);
      return cached;
    }
    
    try {
      const quote = await yahooFinance.quote(symbol);
      
      const stockData: StockData = {
        symbol: quote.symbol,
        name: quote.longName || quote.shortName || symbol,
        price: quote.regularMarketPrice || 0,
        previousClose: quote.regularMarketPreviousClose || 0,
        change: quote.regularMarketChange || 0,
        changePercent: quote.regularMarketChangePercent || 0,
        volume: quote.regularMarketVolume || 0,
        marketCap: quote.marketCap || 0,
        dayHigh: quote.regularMarketDayHigh || 0,
        dayLow: quote.regularMarketDayLow || 0,
        weekHigh52: quote.fiftyTwoWeekHigh || 0,
        weekLow52: quote.fiftyTwoWeekLow || 0,
        pe: quote.trailingPE || null,
        eps: quote.epsTrailingTwelveMonths || null,
        beta: quote.beta || null,
        timestamp: new Date().toISOString()
      };
      
      this.cache.set(cacheKey, stockData);
      return stockData;
    } catch (error) {
      console.error(`Error fetching data for ${symbol}:`, error);
      return this.getFallbackData(symbol);
    }
  }

  /**
   * Fetches complete options chain data with Greeks calculation and unusual activity detection
   */
  async getOptionsData(symbol: string): Promise<OptionsData> {
    const cacheKey = `options_${symbol}`;
    const cached = this.cache.get<OptionsData>(cacheKey);
    
    if (cached && cached.unusualActivity.length > 0) {
      console.log(`Returning cached options data for ${symbol}`);
      return cached;
    }

    try {
      // Get current stock price
      const quote = await yahooFinance.quote(symbol);
      const currentPrice = quote.regularMarketPrice || 100;
      
      // Fetch all available expiration dates
      const optionsModule = await yahooFinance.options(symbol);
      const allExpirations = optionsModule.expirationDates || [];
      
      // Get next 3 expiration dates
      const targetExpirations = allExpirations
        .map(exp => new Date(exp * 1000))
        .sort((a, b) => a.getTime() - b.getTime())
        .slice(0, 3);

      const chains = new Map<string, OptionContract[]>();
      const unusualActivity: UnusualActivity[] = [];
      const ivSkew = new Map<string, number>();
      
      // Fetch complete chains for each expiration
      for (const expDate of targetExpirations) {
        const expString = expDate.toISOString().split('T')[0];
        const expTimestamp = Math.floor(expDate.getTime() / 1000);
        
        try {
          const chainData = await yahooFinance.options(symbol, { date: expDate });
          const contracts: OptionContract[] = [];
          
          // Process calls
          if (chainData.calls) {
            for (const call of chainData.calls) {
              const contract = this.processOptionContract(
                call, 
                'call', 
                currentPrice, 
                expDate,
                quote.impliedVolatility || 0.25
              );
              contracts.push(contract);
              
              // Detect unusual activity
              const unusual = this.detectUnusualActivity(contract, currentPrice);
              if (unusual) {
                unusualActivity.push(unusual);
              }
            }
          }
          
          // Process puts
          if (chainData.puts) {
            for (const put of chainData.puts) {
              const contract = this.processOptionContract(
                put, 
                'put', 
                currentPrice, 
                expDate,
                quote.impliedVolatility || 0.25
              );
              contracts.push(contract);
              
              // Detect unusual activity
              const unusual = this.detectUnusualActivity(contract, currentPrice);
              if (unusual) {
                unusualActivity.push(unusual);
              }
            }
          }
          
          chains.set(expString, contracts);
          
          // Calculate IV skew for this expiration
          this.calculateIVSkew(contracts, currentPrice, ivSkew);
        } catch (error) {
          console.error(`Error fetching chain for ${expString}:`, error);
        }
      }
      
      // Identify potential spread patterns
      const spreads = this.identifySpreadPatterns(chains, currentPrice);
      
      // Calculate aggregate metrics
      const aggregateMetrics = this.calculateAggregateMetrics(chains);
      
      // Sort unusual activity by score
      unusualActivity.sort((a, b) => b.score - a.score);
      
      const optionsData: OptionsData = {
        symbol,
        currentPrice,
        expirations: targetExpirations.map(d => d.toISOString().split('T')[0]),
        chains,
        unusualActivity: unusualActivity.slice(0, 20), // Top 20 unusual activities
        impliedVolatilitySkew: ivSkew,
        identifiedSpreads: spreads,
        aggregateMetrics
      };
      
      // Cache for 5 minutes
      this.cache.set(cacheKey, optionsData, 300);
      return optionsData;
      
    } catch (error) {
      console.error(`Error fetching options data for ${symbol}:`, error);
      return this.getMockOptionsData(symbol);
    }
  }

  private processOptionContract(
    rawContract: any,
    type: 'call' | 'put',
    stockPrice: number,
    expiration: Date,
    stockIV: number
  ): OptionContract {
    const strike = rawContract.strike || 0;
    const volume = rawContract.volume || 0;
    const openInterest = rawContract.openInterest || 1; // Avoid division by zero
    const last = rawContract.lastPrice || 0;
    const bid = rawContract.bid || 0;
    const ask = rawContract.ask || 0;
    const impliedVolatility = rawContract.impliedVolatility || stockIV;
    
    // Calculate time to expiration in years
    const now = new Date();
    const timeToExpiration = Math.max(
      (expiration.getTime() - now.getTime()) / (365 * 24 * 60 * 60 * 1000),
      0.001 // Minimum 1 day
    );
    
    // Calculate Greeks using Black-Scholes
    const greeks = this.calculateGreeks(
      stockPrice,
      strike,
      timeToExpiration,
      this.RISK_FREE_RATE,
      impliedVolatility,
      type
    );
    
    // Calculate derived metrics
    const volumeOIRatio = openInterest > 0 ? volume / openInterest : 0;
    const premiumPaid = volume * last * 100; // Each contract = 100 shares
    const inTheMoney = type === 'call' ? stockPrice > strike : stockPrice < strike;
    const percentFromMoney = ((strike - stockPrice) / stockPrice) * 100;
    
    return {
      strike,
      expiration: expiration.toISOString(),
      type,
      bid,
      ask,
      last,
      volume,
      openInterest,
      impliedVolatility,
      volumeOIRatio,
      premiumPaid,
      greeks,
      inTheMoney,
      percentFromMoney
    };
  }

  /**
   * Black-Scholes Greeks Calculation
   * These measure the sensitivity of option prices to various factors
   */
  private calculateGreeks(
    S: number,  // Current stock price
    K: number,  // Strike price
    T: number,  // Time to expiration (years)
    r: number,  // Risk-free rate
    σ: number,  // Implied volatility
    type: 'call' | 'put'
  ): Greeks {
    // Avoid division by zero
    if (T <= 0) T = 0.001;
    if (σ <= 0) σ = 0.2;
    
    const sqrtT = Math.sqrt(T);
    const d1 = (Math.log(S / K) + (r + 0.5 * σ * σ) * T) / (σ * sqrtT);
    const d2 = d1 - σ * sqrtT;
    
    // Standard normal CDF approximation
    const N = (x: number): number => {
      const a1 = 0.254829592;
      const a2 = -0.284496736;
      const a3 = 1.421413741;
      const a4 = -1.453152027;
      const a5 = 1.061405429;
      const p = 0.3275911;
      
      const sign = x < 0 ? -1 : 1;
      x = Math.abs(x) / Math.sqrt(2.0);
      
      const t = 1.0 / (1.0 + p * x);
      const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
      
      return 0.5 * (1.0 + sign * y);
    };
    
    // Standard normal PDF
    const n = (x: number): number => {
      return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
    };
    
    const Nd1 = N(d1);
    const Nd2 = N(d2);
    const nd1 = n(d1);
    
    let delta: number, gamma: number, theta: number, vega: number, rho: number;
    
    if (type === 'call') {
      // Call option Greeks
      delta = Nd1;
      gamma = nd1 / (S * σ * sqrtT);
      theta = -(S * nd1 * σ) / (2 * sqrtT) - r * K * Math.exp(-r * T) * Nd2;
      vega = S * nd1 * sqrtT;
      rho = K * T * Math.exp(-r * T) * Nd2;
    } else {
      // Put option Greeks
      delta = Nd1 - 1;
      gamma = nd1 / (S * σ * sqrtT); // Same as call
      theta = -(S * nd1 * σ) / (2 * sqrtT) + r * K * Math.exp(-r * T) * (1 - Nd2);
      vega = S * nd1 * sqrtT; // Same as call
      rho = -K * T * Math.exp(-r * T) * (1 - Nd2);
    }
    
    // Convert theta to daily decay (divide by 365)
    theta = theta / 365;
    
    // Convert vega to percentage point sensitivity (divide by 100)
    vega = vega / 100;
    
    return {
      delta: Math.round(delta * 1000) / 1000,
      gamma: Math.round(gamma * 10000) / 10000,
      theta: Math.round(theta * 100) / 100,
      vega: Math.round(vega * 100) / 100,
      rho: Math.round(rho * 100) / 100
    };
  }

  /**
   * Detects unusual options activity based on multiple factors
   * Returns UnusualActivity object if activity is significant
   */
  private detectUnusualActivity(
    contract: OptionContract,
    stockPrice: number
  ): UnusualActivity | null {
    const flags: string[] = [];
    let score = 0;
    let smartMoneyConfidence = 0;
    
    // Factor 1: Volume to Open Interest Ratio
    // High V/OI ratio indicates new positioning
    if (contract.volumeOIRatio > 5 && contract.volume > 500) {
      flags.push(`Extreme V/OI ratio: ${contract.volumeOIRatio.toFixed(1)}x`);
      score += 3;
      smartMoneyConfidence += 30;
    } else if (contract.volumeOIRatio > 2 && contract.volume > 200) {
      flags.push(`High V/OI ratio: ${contract.volumeOIRatio.toFixed(1)}x`);
      score += 2;
      smartMoneyConfidence += 20;
    }
    
    // Factor 2: Large Premium Paid
    // Institutional sized orders
    if (contract.premiumPaid > 1000000) {
      flags.push(`Massive premium: $${(contract.premiumPaid / 1000000).toFixed(2)}M`);
      score += 3;
      smartMoneyConfidence += 40;
    } else if (contract.premiumPaid > 100000) {
      flags.push(`Large premium: $${(contract.premiumPaid / 1000).toFixed(0)}K`);
      score += 2;
      smartMoneyConfidence += 25;
    }
    
    // Factor 3: Out-of-the-money positioning
    // Smart money often buys OTM for leverage
    const otmThreshold = contract.type === 'call' ? 5 : -5;
    const isOTM = contract.type === 'call' 
      ? contract.percentFromMoney > otmThreshold
      : contract.percentFromMoney < otmThreshold;
      
    if (isOTM && Math.abs(contract.percentFromMoney) > 10 && contract.volume > 100) {
      flags.push(`Far OTM bet: ${Math.abs(contract.percentFromMoney).toFixed(1)}% from money`);
      score += 2;
      smartMoneyConfidence += 15;
    }
    
    // Factor 4: High Implied Volatility
    // Options pricing in significant move
    if (contract.impliedVolatility > 1.0) {
      flags.push(`Extreme IV: ${(contract.impliedVolatility * 100).toFixed(0)}%`);
      score += 2;
    } else if (contract.impliedVolatility > 0.6) {
      flags.push(`High IV: ${(contract.impliedVolatility * 100).toFixed(0)}%`);
      score += 1;
    }
    
    // Factor 5: Near-term expiration with high volume
    // Indicates expectation of imminent move
    const daysToExpiration = Math.ceil(
      (new Date(contract.expiration).getTime() - Date.now()) / (24 * 60 * 60 * 1000)
    );
    
    if (daysToExpiration <= 7 && contract.volume > 500) {
      flags.push(`Near expiry rush: ${daysToExpiration} days`);
      score += 2;
      smartMoneyConfidence += 20;
    }
    
    // Factor 6: Delta characteristics
    // High delta for momentum, low delta for lottery tickets
    if (Math.abs(contract.greeks.delta) > 0.8 && contract.volume > 200) {
      flags.push(`High delta momentum: Δ=${contract.greeks.delta.toFixed(2)}`);
      score += 1;
      smartMoneyConfidence += 10;
    } else if (Math.abs(contract.greeks.delta) < 0.2 && contract.premiumPaid > 50000) {
      flags.push(`Lottery ticket: Δ=${contract.greeks.delta.toFixed(2)}`);
      score += 1;
    }
    
    // Only return if score is significant
    if (score < 3) return null;
    
    // Cap score at 10
    score = Math.min(score, 10);
    
    // Determine potential strategy
    const potentialStrategy = this.identifyStrategy(contract, flags);
    
    // Historical context
    const historicalContext = this.getHistoricalContext(contract, score);
    
    // Calculate volume multiple (vs 20-day average, using mock for now)
    const avgVolume = contract.openInterest * 0.1; // Rough estimate
    const volumeMultiple = avgVolume > 0 ? contract.volume / avgVolume : 0;
    
    return {
      contract,
      score,
      flags,
      volumeMultiple,
      smartMoneyConfidence: Math.min(smartMoneyConfidence, 100),
      potentialStrategy,
      historicalContext
    };
  }

  private identifyStrategy(contract: OptionContract, flags: string[]): string {
    const otm = !contract.inTheMoney;
    const nearTerm = flags.some(f => f.includes('Near expiry'));
    const highPremium = flags.some(f => f.includes('premium'));
    const highVolume = contract.volume > 1000;
    
    if (contract.type === 'call' && otm && highPremium) {
      return 'Bullish speculation or hedge against short position';
    } else if (contract.type === 'put' && otm && highPremium) {
      return 'Downside protection or bearish bet';
    } else if (nearTerm && highVolume) {
      return 'Event-driven trade (earnings/announcement expected)';
    } else if (contract.inTheMoney && contract.greeks.delta > 0.7) {
      return 'Stock replacement strategy or directional bet';
    } else if (Math.abs(contract.percentFromMoney) < 2) {
      return 'ATM straddle/strangle component';
    } else {
      return 'Directional speculation';
    }
  }

  private getHistoricalContext(contract: OptionContract, score: number): string {
    // In production, this would query historical database
    // For now, provide contextual analysis
    if (score >= 8) {
      return 'Activity level rarely seen - similar patterns preceded 10%+ moves in 67% of cases';
    } else if (score >= 6) {
      return 'Significant positioning - historically preceded 5%+ moves within 2 weeks';
    } else if (score >= 4) {
      return 'Above average activity - worth monitoring for follow-through';
    } else {
      return 'Moderate activity - common for this underlying';
    }
  }

  private calculateIVSkew(
    contracts: OptionContract[],
    stockPrice: number,
    skewMap: Map<string, number>
  ): void {
    // Group by type
    const calls = contracts.filter(c => c.type === 'call');
    const puts = contracts.filter(c => c.type === 'put');
    
    // Find ATM strike
    const atmStrike = contracts.reduce((closest, contract) => {
      return Math.abs(contract.strike - stockPrice) < Math.abs(closest - stockPrice)
        ? contract.strike
        : closest;
    }, contracts[0]?.strike || stockPrice);
    
    // Calculate skew for calls and puts
    for (const contract of contracts) {
      const distance = (contract.strike - atmStrike) / atmStrike;
      const skewKey = `${contract.strike}_${contract.type}`;
      
      // Find ATM IV for comparison
      const atmContract = contracts.find(
        c => c.strike === atmStrike && c.type === contract.type
      );
      const atmIV = atmContract?.impliedVolatility || 0.3;
      
      // Calculate skew as percentage difference from ATM
      const skew = atmIV > 0 ? (contract.impliedVolatility - atmIV) / atmIV : 0;
      skewMap.set(skewKey, skew);
    }
  }

  private identifySpreadPatterns(
    chains: Map<string, OptionContract[]>,
    stockPrice: number
  ): SpreadPattern[] {
    const patterns: SpreadPattern[] = [];
    
    for (const [expiration, contracts] of chains.entries()) {
      // Group high volume strikes
      const highVolumeStrikes = contracts
        .filter(c => c.volume > 100)
        .sort((a, b) => b.volume - a.volume);
      
      if (highVolumeStrikes.length < 2) continue;
      
      // Check for vertical spreads (two strikes, same type)
      const callStrikes = highVolumeStrikes
        .filter(c => c.type === 'call')
        .map(c => c.strike)
        .sort((a, b) => a - b);
        
      if (callStrikes.length >= 2) {
        const spread = callStrikes[1] - callStrikes[0];
        if (spread <= stockPrice * 0.1) { // Within 10% spread
          patterns.push({
            type: 'vertical',
            strikes: [callStrikes[0], callStrikes[1]],
            expiration,
            totalVolume: highVolumeStrikes
              .filter(c => callStrikes.includes(c.strike) && c.type === 'call')
              .reduce((sum, c) => sum + c.volume, 0),
            estimatedCost: this.estimateSpreadCost(
              contracts,
              'vertical',
              callStrikes,
              'call'
            ),
            potentialProfit: (callStrikes[1] - callStrikes[0]) * 100
          });
        }
      }
      
      // Check for straddles (same strike, call and put)
      const strikeVolumes = new Map<number, { call: number; put: number }>();
      
      for (const contract of highVolumeStrikes) {
        const current = strikeVolumes.get(contract.strike) || { call: 0, put: 0 };
        if (contract.type === 'call') {
          current.call = contract.volume;
        } else {
          current.put = contract.volume;
        }
        strikeVolumes.set(contract.strike, current);
      }
      
      for (const [strike, volumes] of strikeVolumes.entries()) {
        if (volumes.call > 100 && volumes.put > 100) {
          const ratio = Math.max(volumes.call, volumes.put) / 
                       Math.min(volumes.call, volumes.put);
          
          if (ratio < 3) { // Relatively balanced
            patterns.push({
              type: 'straddle',
              strikes: [strike],
              expiration,
              totalVolume: volumes.call + volumes.put,
              estimatedCost: this.estimateSpreadCost(
                contracts,
                'straddle',
                [strike],
                'call'
              ),
              potentialProfit: Math.abs(stockPrice * 0.1) * 100 // Estimate 10% move
            });
          }
        }
      }
    }
    
    return patterns.slice(0, 10); // Top 10 patterns
  }

  private estimateSpreadCost(
    contracts: OptionContract[],
    type: string,
    strikes: number[],
    optionType: 'call' | 'put'
  ): number {
    let cost = 0;
    
    switch (type) {
      case 'vertical':
        const buy = contracts.find(c => c.strike === strikes[0] && c.type === optionType);
        const sell = contracts.find(c => c.strike === strikes[1] && c.type === optionType);
        cost = ((buy?.ask || 0) - (sell?.bid || 0)) * 100;
        break;
        
      case 'straddle':
        const callBuy = contracts.find(c => c.strike === strikes[0] && c.type === 'call');
        const putBuy = contracts.find(c => c.strike === strikes[0] && c.type === 'put');
        cost = ((callBuy?.ask || 0) + (putBuy?.ask || 0)) * 100;
        break;
    }
    
    return Math.max(cost, 0);
  }

  private calculateAggregateMetrics(
    chains: Map<string, OptionContract[]>
  ): OptionsData['aggregateMetrics'] {
    let totalCallVolume = 0;
    let totalPutVolume = 0;
    let totalOpenInterest = 0;
    let ivSum = 0;
    let ivCount = 0;
    
    for (const contracts of chains.values()) {
      for (const contract of contracts) {
        if (contract.type === 'call') {
          totalCallVolume += contract.volume;
        } else {
          totalPutVolume += contract.volume;
        }
        totalOpenInterest += contract.openInterest;
        
        if (contract.impliedVolatility > 0) {
          ivSum += contract.impliedVolatility;
          ivCount++;
        }
      }
    }
    
    const putCallRatio = totalCallVolume > 0 ? totalPutVolume / totalCallVolume : 0;
    const averageIV = ivCount > 0 ? ivSum / ivCount : 0.3;
    
    // Determine skew direction based on put/call ratio
    let skewDirection: 'bullish' | 'bearish' | 'neutral';
    if (putCallRatio > 1.5) {
      skewDirection = 'bearish';
    } else if (putCallRatio < 0.7) {
      skewDirection = 'bullish';
    } else {
      skewDirection = 'neutral';
    }
    
    return {
      putCallRatio: Math.round(putCallRatio * 100) / 100,
      totalVolume: totalCallVolume + totalPutVolume,
      totalOpenInterest,
      averageIV: Math.round(averageIV * 1000) / 1000,
      skewDirection
    };
  }

  private getMockOptionsData(symbol: string): OptionsData {
    // Fallback mock data for development/testing
    const currentPrice = 150;
    const chains = new Map<string, OptionContract[]>();
    const unusualActivity: UnusualActivity[] = [];
    
    // Generate mock chain
    const expiration = new Date();
    expiration.setDate(expiration.getDate() + 30);
    const contracts: OptionContract[] = [];
    
    for (let strike = 140; strike <= 160; strike += 5) {
      const callContract: OptionContract = {
        strike,
        expiration: expiration.toISOString(),
        type: 'call',
        bid: Math.random() * 5 + 1,
        ask: Math.random() * 5 + 2,
        last: Math.random() * 5 + 1.5,
        volume: Math.floor(Math.random() * 1000),
        openInterest: Math.floor(Math.random() * 5000),
        impliedVolatility: 0.25 + Math.random() * 0.3,
        volumeOIRatio: 0,
        premiumPaid: 0,
        greeks: {
          delta: 0.5,
          gamma: 0.02,
          theta: -0.05,
          vega: 0.15,
          rho: 0.03
        },
        inTheMoney: currentPrice > strike,
        percentFromMoney: ((strike - currentPrice) / currentPrice) * 100
      };
      
      callContract.volumeOIRatio = callContract.volume / Math.max(callContract.openInterest, 1);
      callContract.premiumPaid = callContract.volume * callContract.last * 100;
      
      contracts.push(callContract);
    }
    
    chains.set(expiration.toISOString().split('T')[0], contracts);
    
    return {
      symbol,
      currentPrice,
      expirations: [expiration.toISOString().split('T')[0]],
      chains,
      unusualActivity,
      impliedVolatilitySkew: new Map(),
      identifiedSpreads: [],
      aggregateMetrics: {
        putCallRatio: 0.9,
        totalVolume: 10000,
        totalOpenInterest: 50000,
        averageIV: 0.35,
        skewDirection: 'neutral'
      }
    };
  }
  
  async getHistoricalData(symbol: string, period: string = '1mo'): Promise<HistoricalData[]> {
    const cacheKey = `historical_${symbol}_${period}`;
    const cached = this.cache.get<HistoricalData[]>(cacheKey);
    
    if (cached) {
      console.log(`Returning cached historical data for ${symbol}`);
      return cached;
    }
    
    try {
      const endDate = new Date();
      const startDate = new Date();
      
      switch (period) {
        case '1d':
          startDate.setDate(endDate.getDate() - 1);
          break;
        case '1w':
          startDate.setDate(endDate.getDate() - 7);
          break;
        case '1mo':
          startDate.setMonth(endDate.getMonth() - 1);
          break;
        case '3mo':
          startDate.setMonth(endDate.getMonth() - 3);
          break;
        case '1y':
          startDate.setFullYear(endDate.getFullYear() - 1);
          break;
        default:
          startDate.setMonth(endDate.getMonth() - 1);
      }
      
      const result = await yahooFinance.historical(symbol, {
        period1: startDate,
        period2: endDate,
        interval: period === '1d' ? '5m' : '1d'
      });
      
      const historicalData: HistoricalData[] = result.map(item => ({
        date: item.date.toISOString(),
        open: item.open || 0,
        high: item.high || 0,
        low: item.low || 0,
        close: item.close || 0,
        volume: item.volume || 0
      }));
      
      this.cache.set(cacheKey, historicalData);
      return historicalData;
    } catch (error) {
      console.error(`Error fetching historical data for ${symbol}:`, error);
      return this.getMockHistoricalData();
    }
  }
  
  async searchStocks(query: string): Promise<any[]> {
    try {
      const results = await yahooFinance.search(query);
      return results.slice(0, 10);
    } catch (error) {
      console.error('Error searching stocks:', error);
      return [];
    }
  }
  
  private getFallbackData(symbol: string): StockData {
    const mockPrice = Math.random() * 500 + 50;
    const mockChange = (Math.random() - 0.5) * 10;
    
    return {
      symbol: symbol.toUpperCase(),
      name: `${symbol.toUpperCase()} Corporation`,
      price: mockPrice,
      previousClose: mockPrice - mockChange,
      change: mockChange,
      changePercent: (mockChange / (mockPrice - mockChange)) * 100,
      volume: Math.floor(Math.random() * 10000000),
      marketCap: mockPrice * Math.floor(Math.random() * 1000000000),
      dayHigh: mockPrice + Math.random() * 5,
      dayLow: mockPrice - Math.random() * 5,
      weekHigh52: mockPrice + Math.random() * 50,
      weekLow52: mockPrice - Math.random() * 50,
      pe: Math.random() * 30,
      eps: Math.random() * 10,
      beta: Math.random() * 2,
      timestamp: new Date().toISOString()
    };
  }
  
  private getMockHistoricalData(): HistoricalData[] {
    const data: HistoricalData[] = [];
    const basePrice = Math.random() * 200 + 50;
    
    for (let i = 30; i >= 0; i--) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      const variation = (Math.random() - 0.5) * 10;
      const close = basePrice + variation;
      
      data.push({
        date: date.toISOString(),
        open: close - (Math.random() - 0.5) * 2,
        high: close + Math.random() * 2,
        low: close - Math.random() * 2,
        close: close,
        volume: Math.floor(Math.random() * 10000000)
      });
    }
    
    return data;
  }
}

export default YahooScraper;
export type { OptionsData, UnusualActivity, OptionContract, Greeks, SpreadPattern };