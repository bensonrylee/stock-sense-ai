import NodeCache from 'node-cache';
import { OptionContract, UnusualActivity, OptionsData } from '../scrapers/yahoo';

interface OptionsFlow {
  timestamp: Date;
  symbol: string;
  contract: OptionContract;
  executionType: 'sweep' | 'block' | 'regular';
  aggressor: 'buyer' | 'seller' | 'unknown';
  premiumPaid: number;
  unusualScore: number;
}

interface PatternDetection {
  type: 'sweep' | 'block' | 'repeat_strike' | 'spread_building' | 'rolling';
  confidence: number;
  description: string;
  strikes: number[];
  totalVolume: number;
  estimatedIntent: 'bullish' | 'bearish' | 'hedge' | 'volatility_play';
}

interface SmartMoneyIndicators {
  orderSize: 'retail' | 'institutional';
  executionQuality: 'poor' | 'average' | 'excellent';
  timing: 'random' | 'strategic';
  priceImprovement: boolean;
  hiddenLiquidity: boolean;
  confidence: number;
}

interface HistoricalComparison {
  isUnusual: boolean;
  percentile: number;  // Where this activity ranks historically (0-100)
  similarPatterns: number;  // Number of similar historical patterns
  averageOutcome: {
    direction: 'up' | 'down' | 'neutral';
    magnitude: number;  // Average % move
    timeframe: number;  // Days to realization
  };
}

interface MarketWideFlow {
  symbol: string;
  netPremium: number;  // Call premium - Put premium
  flowDirection: 'bullish' | 'bearish' | 'neutral';
  unusualScore: number;
  dominantExpiration: string;
  smartMoneyConfidence: number;
}

/**
 * Advanced options flow analyzer with pattern recognition and unusual activity detection
 */
export class UnusualOptionsTracker {
  private flowHistory: Map<string, OptionsFlow[]>;  // Symbol -> Flow history
  private patternCache: NodeCache;
  private historicalPatterns: Map<string, HistoricalComparison[]>;
  private readonly FLOW_WINDOW_HOURS = 24;
  private readonly MIN_INSTITUTIONAL_SIZE = 100000;  // $100K premium
  private readonly SWEEP_TIME_WINDOW = 30;  // seconds
  
  constructor() {
    this.flowHistory = new Map();
    this.patternCache = new NodeCache({ stdTTL: 300 });  // 5 min cache
    this.historicalPatterns = new Map();
  }
  
  /**
   * Analyzes a single options trade and scores its unusualness
   */
  analyzeFlow(
    contract: OptionContract,
    symbol: string,
    stockPrice: number,
    recentFlows?: OptionsFlow[]
  ): OptionsFlow {
    const timestamp = new Date();
    
    // Determine execution type based on order characteristics
    const executionType = this.detectExecutionType(contract, recentFlows);
    
    // Identify if buyer or seller initiated
    const aggressor = this.identifyAggressor(contract);
    
    // Calculate unusual score (1-10)
    const unusualScore = this.calculateUnusualScore(
      contract,
      stockPrice,
      executionType,
      aggressor
    );
    
    const flow: OptionsFlow = {
      timestamp,
      symbol,
      contract,
      executionType,
      aggressor,
      premiumPaid: contract.premiumPaid,
      unusualScore
    };
    
    // Add to history
    this.addToHistory(symbol, flow);
    
    return flow;
  }
  
  /**
   * Detects patterns in recent options flow
   */
  detectPatterns(symbol: string, flows?: OptionsFlow[]): PatternDetection[] {
    const patterns: PatternDetection[] = [];
    const recentFlows = flows || this.getRecentFlows(symbol, 60);  // Last hour
    
    if (recentFlows.length < 2) return patterns;
    
    // Pattern 1: Sweep Detection
    // Multiple orders hitting multiple exchanges within seconds
    const sweeps = this.detectSweeps(recentFlows);
    patterns.push(...sweeps);
    
    // Pattern 2: Block Trades
    // Single large institutional sized orders
    const blocks = this.detectBlockTrades(recentFlows);
    patterns.push(...blocks);
    
    // Pattern 3: Repeat Strike Activity
    // Same strike being hit repeatedly
    const repeats = this.detectRepeatStrikes(recentFlows);
    patterns.push(...repeats);
    
    // Pattern 4: Spread Building
    // Coordinated activity across multiple strikes
    const spreads = this.detectSpreadBuilding(recentFlows);
    patterns.push(...spreads);
    
    // Pattern 5: Rolling Activity
    // Closing one position and opening another
    const rolling = this.detectRollingActivity(recentFlows);
    patterns.push(...rolling);
    
    return patterns.sort((a, b) => b.confidence - a.confidence);
  }
  
  /**
   * Identifies smart money vs retail flow
   */
  identifySmartMoney(flow: OptionsFlow): SmartMoneyIndicators {
    const contract = flow.contract;
    let confidence = 0;
    
    // Factor 1: Order Size
    // Institutional traders typically trade in larger sizes
    const orderSize = contract.premiumPaid > this.MIN_INSTITUTIONAL_SIZE 
      ? 'institutional' : 'retail';
    if (orderSize === 'institutional') confidence += 30;
    
    // Factor 2: Execution Quality
    // Smart money gets better fills
    const spread = contract.ask - contract.bid;
    const midpoint = (contract.ask + contract.bid) / 2;
    const executionPrice = contract.last;
    
    let executionQuality: 'poor' | 'average' | 'excellent';
    if (Math.abs(executionPrice - midpoint) < spread * 0.1) {
      executionQuality = 'excellent';
      confidence += 25;
    } else if (Math.abs(executionPrice - midpoint) < spread * 0.3) {
      executionQuality = 'average';
      confidence += 10;
    } else {
      executionQuality = 'poor';
    }
    
    // Factor 3: Timing
    // Smart money often trades at strategic times
    const hour = flow.timestamp.getHours();
    const isMarketOpen = hour >= 9 && hour <= 10;  // First hour
    const isMarketClose = hour >= 15 && hour <= 16;  // Last hour
    
    const timing = (isMarketOpen || isMarketClose) ? 'strategic' : 'random';
    if (timing === 'strategic') confidence += 15;
    
    // Factor 4: Price Improvement
    // Execution better than NBBO suggests hidden liquidity
    const priceImprovement = flow.aggressor === 'buyer' 
      ? executionPrice < contract.ask
      : executionPrice > contract.bid;
    if (priceImprovement) confidence += 15;
    
    // Factor 5: Hidden Liquidity
    // Large orders that don't move the market
    const hiddenLiquidity = contract.volume > contract.openInterest * 0.1 && 
                           spread < contract.last * 0.02;
    if (hiddenLiquidity) confidence += 15;
    
    return {
      orderSize,
      executionQuality,
      timing,
      priceImprovement,
      hiddenLiquidity,
      confidence: Math.min(confidence, 100)
    };
  }
  
  /**
   * Compares current activity to historical patterns
   */
  compareToHistory(
    symbol: string,
    contract: OptionContract,
    stockPrice: number
  ): HistoricalComparison {
    // In production, this would query a historical database
    // For now, we'll use statistical modeling
    
    const moneyness = contract.percentFromMoney;
    const volumeRatio = contract.volumeOIRatio;
    const ivRank = this.calculateIVRank(contract.impliedVolatility);
    
    // Calculate percentile based on volume/OI ratio
    // Using exponential distribution as approximation
    const lambda = 0.5;  // Rate parameter
    const percentile = (1 - Math.exp(-lambda * volumeRatio)) * 100;
    
    // Determine if unusual based on multiple factors
    const isUnusual = percentile > 90 || 
                     contract.premiumPaid > 500000 ||
                     (Math.abs(moneyness) > 20 && contract.volume > 500);
    
    // Estimate historical outcome based on pattern
    let direction: 'up' | 'down' | 'neutral' = 'neutral';
    let magnitude = 0;
    
    if (contract.type === 'call' && contract.premiumPaid > 100000) {
      direction = moneyness < 0 ? 'up' : 'neutral';  // ITM calls bullish
      magnitude = Math.min(Math.abs(moneyness) * 0.5, 10);  // Cap at 10%
    } else if (contract.type === 'put' && contract.premiumPaid > 100000) {
      direction = moneyness > 0 ? 'down' : 'neutral';  // ITM puts bearish
      magnitude = Math.min(Math.abs(moneyness) * 0.5, 10);
    }
    
    // Time to realization typically 5-20 days for unusual options
    const timeframe = Math.round(7 + Math.random() * 13);
    
    // Estimate number of similar patterns (mock data)
    const similarPatterns = Math.floor(100 * (1 - percentile / 100));
    
    return {
      isUnusual,
      percentile: Math.round(percentile),
      similarPatterns,
      averageOutcome: {
        direction,
        magnitude,
        timeframe
      }
    };
  }
  
  /**
   * Aggregates market-wide unusual options activity
   */
  getMarketWideUnusualActivity(
    symbolsData: Map<string, OptionsData>
  ): MarketWideFlow[] {
    const marketFlow: MarketWideFlow[] = [];
    
    for (const [symbol, optionsData] of symbolsData.entries()) {
      let callPremium = 0;
      let putPremium = 0;
      let maxUnusualScore = 0;
      let dominantExpiration = '';
      let maxExpVolume = 0;
      
      // Calculate net premium flow
      for (const [expiration, contracts] of optionsData.chains.entries()) {
        let expVolume = 0;
        
        for (const contract of contracts) {
          if (contract.type === 'call') {
            callPremium += contract.premiumPaid;
          } else {
            putPremium += contract.premiumPaid;
          }
          expVolume += contract.volume;
        }
        
        if (expVolume > maxExpVolume) {
          maxExpVolume = expVolume;
          dominantExpiration = expiration;
        }
      }
      
      // Get maximum unusual score
      for (const unusual of optionsData.unusualActivity) {
        maxUnusualScore = Math.max(maxUnusualScore, unusual.score);
      }
      
      const netPremium = callPremium - putPremium;
      
      // Determine flow direction
      let flowDirection: 'bullish' | 'bearish' | 'neutral';
      const premiumRatio = callPremium / (putPremium || 1);
      
      if (premiumRatio > 2) {
        flowDirection = 'bullish';
      } else if (premiumRatio < 0.5) {
        flowDirection = 'bearish';
      } else {
        flowDirection = 'neutral';
      }
      
      // Calculate smart money confidence
      const smartMoneyConfidence = this.calculateAggregateSmartMoney(
        optionsData.unusualActivity
      );
      
      marketFlow.push({
        symbol,
        netPremium,
        flowDirection,
        unusualScore: maxUnusualScore,
        dominantExpiration,
        smartMoneyConfidence
      });
    }
    
    // Sort by unusual score
    return marketFlow.sort((a, b) => b.unusualScore - a.unusualScore);
  }
  
  /**
   * Maintains rolling 24-hour window of flow data
   */
  private addToHistory(symbol: string, flow: OptionsFlow): void {
    if (!this.flowHistory.has(symbol)) {
      this.flowHistory.set(symbol, []);
    }
    
    const history = this.flowHistory.get(symbol)!;
    history.push(flow);
    
    // Remove flows older than 24 hours
    const cutoff = new Date();
    cutoff.setHours(cutoff.getHours() - this.FLOW_WINDOW_HOURS);
    
    const filtered = history.filter(f => f.timestamp > cutoff);
    this.flowHistory.set(symbol, filtered);
  }
  
  private getRecentFlows(symbol: string, minutes: number): OptionsFlow[] {
    const history = this.flowHistory.get(symbol) || [];
    const cutoff = new Date();
    cutoff.setMinutes(cutoff.getMinutes() - minutes);
    
    return history.filter(f => f.timestamp > cutoff);
  }
  
  private detectExecutionType(
    contract: OptionContract,
    recentFlows?: OptionsFlow[]
  ): 'sweep' | 'block' | 'regular' {
    // Block trade: Single large order
    if (contract.premiumPaid > 500000) {
      return 'block';
    }
    
    // Sweep: Multiple orders in quick succession
    if (recentFlows && recentFlows.length > 0) {
      const recentSameStrike = recentFlows.filter(
        f => f.contract.strike === contract.strike &&
             f.contract.type === contract.type &&
             (Date.now() - f.timestamp.getTime()) < this.SWEEP_TIME_WINDOW * 1000
      );
      
      if (recentSameStrike.length >= 3) {
        return 'sweep';
      }
    }
    
    return 'regular';
  }
  
  private identifyAggressor(contract: OptionContract): 'buyer' | 'seller' | 'unknown' {
    // If execution at ask, buyer initiated
    // If execution at bid, seller initiated
    const midpoint = (contract.ask + contract.bid) / 2;
    
    if (contract.last >= midpoint + (contract.ask - contract.bid) * 0.25) {
      return 'buyer';
    } else if (contract.last <= midpoint - (contract.ask - contract.bid) * 0.25) {
      return 'seller';
    }
    
    return 'unknown';
  }
  
  private calculateUnusualScore(
    contract: OptionContract,
    stockPrice: number,
    executionType: 'sweep' | 'block' | 'regular',
    aggressor: 'buyer' | 'seller' | 'unknown'
  ): number {
    let score = 0;
    
    // Base score from volume/OI ratio
    if (contract.volumeOIRatio > 10) score += 3;
    else if (contract.volumeOIRatio > 5) score += 2;
    else if (contract.volumeOIRatio > 2) score += 1;
    
    // Premium size
    if (contract.premiumPaid > 1000000) score += 3;
    else if (contract.premiumPaid > 250000) score += 2;
    else if (contract.premiumPaid > 50000) score += 1;
    
    // Execution type
    if (executionType === 'sweep') score += 2;
    else if (executionType === 'block') score += 1;
    
    // Aggressor
    if (aggressor === 'buyer' && contract.type === 'call') score += 1;
    if (aggressor === 'buyer' && contract.type === 'put') score += 1;
    
    // OTM positioning
    if (Math.abs(contract.percentFromMoney) > 10 && contract.volume > 500) {
      score += 1;
    }
    
    return Math.min(score, 10);
  }
  
  private detectSweeps(flows: OptionsFlow[]): PatternDetection[] {
    const patterns: PatternDetection[] = [];
    const strikeGroups = new Map<string, OptionsFlow[]>();
    
    // Group by strike and type
    for (const flow of flows) {
      const key = `${flow.contract.strike}_${flow.contract.type}`;
      if (!strikeGroups.has(key)) {
        strikeGroups.set(key, []);
      }
      strikeGroups.get(key)!.push(flow);
    }
    
    // Look for rapid succession orders
    for (const [key, group] of strikeGroups.entries()) {
      if (group.length < 3) continue;
      
      // Check if orders came in within sweep window
      const sorted = group.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
      const timeSpan = sorted[sorted.length - 1].timestamp.getTime() - sorted[0].timestamp.getTime();
      
      if (timeSpan < this.SWEEP_TIME_WINDOW * 1000) {
        const totalVolume = group.reduce((sum, f) => sum + f.contract.volume, 0);
        const totalPremium = group.reduce((sum, f) => sum + f.premiumPaid, 0);
        
        patterns.push({
          type: 'sweep',
          confidence: Math.min(group.length * 20, 90),
          description: `Sweep detected: ${group.length} orders in ${Math.round(timeSpan/1000)}s`,
          strikes: [group[0].contract.strike],
          totalVolume,
          estimatedIntent: this.estimateIntent(group[0].contract.type, totalPremium)
        });
      }
    }
    
    return patterns;
  }
  
  private detectBlockTrades(flows: OptionsFlow[]): PatternDetection[] {
    const patterns: PatternDetection[] = [];
    
    for (const flow of flows) {
      if (flow.executionType === 'block') {
        patterns.push({
          type: 'block',
          confidence: 85,
          description: `Block trade: $${(flow.premiumPaid / 1000000).toFixed(2)}M premium`,
          strikes: [flow.contract.strike],
          totalVolume: flow.contract.volume,
          estimatedIntent: this.estimateIntent(flow.contract.type, flow.premiumPaid)
        });
      }
    }
    
    return patterns;
  }
  
  private detectRepeatStrikes(flows: OptionsFlow[]): PatternDetection[] {
    const patterns: PatternDetection[] = [];
    const strikeCount = new Map<number, number>();
    
    for (const flow of flows) {
      const count = strikeCount.get(flow.contract.strike) || 0;
      strikeCount.set(flow.contract.strike, count + 1);
    }
    
    for (const [strike, count] of strikeCount.entries()) {
      if (count >= 5) {
        const strikeFlows = flows.filter(f => f.contract.strike === strike);
        const totalVolume = strikeFlows.reduce((sum, f) => sum + f.contract.volume, 0);
        const totalPremium = strikeFlows.reduce((sum, f) => sum + f.premiumPaid, 0);
        const callCount = strikeFlows.filter(f => f.contract.type === 'call').length;
        const putCount = strikeFlows.filter(f => f.contract.type === 'put').length;
        
        patterns.push({
          type: 'repeat_strike',
          confidence: Math.min(count * 10, 80),
          description: `Strike $${strike} hit ${count} times`,
          strikes: [strike],
          totalVolume,
          estimatedIntent: callCount > putCount ? 'bullish' : 
                         putCount > callCount ? 'bearish' : 'volatility_play'
        });
      }
    }
    
    return patterns;
  }
  
  private detectSpreadBuilding(flows: OptionsFlow[]): PatternDetection[] {
    const patterns: PatternDetection[] = [];
    
    // Look for coordinated activity across multiple strikes
    const timeWindows = this.groupByTimeWindow(flows, 300);  // 5 minute windows
    
    for (const window of timeWindows) {
      if (window.length < 4) continue;
      
      const strikes = [...new Set(window.map(f => f.contract.strike))].sort((a, b) => a - b);
      
      if (strikes.length >= 2) {
        const totalVolume = window.reduce((sum, f) => sum + f.contract.volume, 0);
        const callVolume = window.filter(f => f.contract.type === 'call')
                                .reduce((sum, f) => sum + f.contract.volume, 0);
        const putVolume = window.filter(f => f.contract.type === 'put')
                               .reduce((sum, f) => sum + f.contract.volume, 0);
        
        // Check for vertical spread pattern
        if (strikes.length === 2 && Math.abs(strikes[1] - strikes[0]) <= strikes[0] * 0.1) {
          patterns.push({
            type: 'spread_building',
            confidence: 70,
            description: `Vertical spread: $${strikes[0]}-$${strikes[1]}`,
            strikes,
            totalVolume,
            estimatedIntent: callVolume > putVolume ? 'bullish' : 'bearish'
          });
        }
        
        // Check for butterfly/condor pattern
        if (strikes.length >= 3) {
          patterns.push({
            type: 'spread_building',
            confidence: 60,
            description: `Complex spread across ${strikes.length} strikes`,
            strikes,
            totalVolume,
            estimatedIntent: 'volatility_play'
          });
        }
      }
    }
    
    return patterns;
  }
  
  private detectRollingActivity(flows: OptionsFlow[]): PatternDetection[] {
    const patterns: PatternDetection[] = [];
    
    // Look for sell-to-open followed by buy-to-open at different strikes/expirations
    const timeWindows = this.groupByTimeWindow(flows, 600);  // 10 minute windows
    
    for (const window of timeWindows) {
      const sellers = window.filter(f => f.aggressor === 'seller');
      const buyers = window.filter(f => f.aggressor === 'buyer');
      
      if (sellers.length > 0 && buyers.length > 0) {
        const sellerStrikes = sellers.map(f => f.contract.strike);
        const buyerStrikes = buyers.map(f => f.contract.strike);
        
        // Check if different strikes (indicating rolling)
        const hasRoll = sellerStrikes.some(s => !buyerStrikes.includes(s)) ||
                       buyerStrikes.some(b => !sellerStrikes.includes(b));
        
        if (hasRoll) {
          const allStrikes = [...new Set([...sellerStrikes, ...buyerStrikes])];
          const totalVolume = window.reduce((sum, f) => sum + f.contract.volume, 0);
          
          patterns.push({
            type: 'rolling',
            confidence: 65,
            description: `Position rolling detected across ${allStrikes.length} strikes`,
            strikes: allStrikes,
            totalVolume,
            estimatedIntent: 'hedge'
          });
        }
      }
    }
    
    return patterns;
  }
  
  private groupByTimeWindow(flows: OptionsFlow[], windowSeconds: number): OptionsFlow[][] {
    const windows: OptionsFlow[][] = [];
    const sorted = flows.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    
    let currentWindow: OptionsFlow[] = [];
    let windowStart = sorted[0]?.timestamp.getTime() || Date.now();
    
    for (const flow of sorted) {
      if (flow.timestamp.getTime() - windowStart > windowSeconds * 1000) {
        if (currentWindow.length > 0) {
          windows.push(currentWindow);
        }
        currentWindow = [flow];
        windowStart = flow.timestamp.getTime();
      } else {
        currentWindow.push(flow);
      }
    }
    
    if (currentWindow.length > 0) {
      windows.push(currentWindow);
    }
    
    return windows;
  }
  
  private estimateIntent(
    type: 'call' | 'put',
    premium: number
  ): 'bullish' | 'bearish' | 'hedge' | 'volatility_play' {
    if (type === 'call' && premium > 100000) return 'bullish';
    if (type === 'put' && premium > 100000) return 'bearish';
    if (premium > 500000) return 'hedge';
    return 'volatility_play';
  }
  
  private calculateIVRank(iv: number): number {
    // IV Rank: Where current IV sits relative to 52-week range
    // Using approximation for demo
    const typicalLowIV = 0.15;
    const typicalHighIV = 0.80;
    
    const rank = ((iv - typicalLowIV) / (typicalHighIV - typicalLowIV)) * 100;
    return Math.max(0, Math.min(100, rank));
  }
  
  private calculateAggregateSmartMoney(unusual: UnusualActivity[]): number {
    if (unusual.length === 0) return 0;
    
    const totalConfidence = unusual.reduce((sum, u) => sum + u.smartMoneyConfidence, 0);
    return Math.round(totalConfidence / unusual.length);
  }
}

export default UnusualOptionsTracker;
export type { 
  OptionsFlow, 
  PatternDetection, 
  SmartMoneyIndicators, 
  HistoricalComparison,
  MarketWideFlow 
};