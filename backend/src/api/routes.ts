import { Router, Request, Response } from 'express';
import YahooScraper, { OptionsData, UnusualActivity } from '../scrapers/yahoo';
import UnusualOptionsTracker, { 
  OptionsFlow, 
  PatternDetection,
  MarketWideFlow 
} from '../analysis/options-analyzer';

const router = Router();
const scraper = new YahooScraper();
const optionsTracker = new UnusualOptionsTracker();

// Store flow data temporarily (in production, use Redis/database)
const flowCache = new Map<string, OptionsFlow[]>();
const MAX_FLOW_CACHE = 100;  // Last 100 flows per symbol

router.get('/stock/:symbol', async (req: Request, res: Response) => {
  try {
    const { symbol } = req.params;
    
    if (!symbol) {
      return res.status(400).json({ error: 'Symbol is required' });
    }
    
    const stockData = await scraper.getStockData(symbol.toUpperCase());
    res.json(stockData);
  } catch (error) {
    console.error('Error fetching stock data:', error);
    res.status(500).json({ 
      error: 'Failed to fetch stock data',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

router.get('/stock/:symbol/history', async (req: Request, res: Response) => {
  try {
    const { symbol } = req.params;
    const { period = '1mo' } = req.query;
    
    if (!symbol) {
      return res.status(400).json({ error: 'Symbol is required' });
    }
    
    const historicalData = await scraper.getHistoricalData(
      symbol.toUpperCase(),
      period as string
    );
    res.json(historicalData);
  } catch (error) {
    console.error('Error fetching historical data:', error);
    res.status(500).json({ 
      error: 'Failed to fetch historical data',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

router.get('/search', async (req: Request, res: Response) => {
  try {
    const { q } = req.query;
    
    if (!q || typeof q !== 'string') {
      return res.status(400).json({ error: 'Query parameter is required' });
    }
    
    const results = await scraper.searchStocks(q);
    res.json(results);
  } catch (error) {
    console.error('Error searching stocks:', error);
    res.status(500).json({ 
      error: 'Failed to search stocks',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

router.get('/trending', async (req: Request, res: Response) => {
  try {
    const trendingSymbols = ['AAPL', 'GOOGL', 'MSFT', 'AMZN', 'TSLA', 'META', 'NVDA', 'AMD'];
    const trendingStocks = await Promise.all(
      trendingSymbols.map(symbol => scraper.getStockData(symbol))
    );
    res.json(trendingStocks);
  } catch (error) {
    console.error('Error fetching trending stocks:', error);
    res.status(500).json({ 
      error: 'Failed to fetch trending stocks',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

/**
 * OPTIONS CHAIN ENDPOINTS
 */

// Get complete options chain with Greeks and unusual activity
router.get('/options/:symbol/chain', async (req: Request, res: Response) => {
  try {
    const { symbol } = req.params;
    
    if (!symbol) {
      return res.status(400).json({ error: 'Symbol is required' });
    }
    
    const optionsData = await scraper.getOptionsData(symbol.toUpperCase());
    
    // Convert Maps to objects for JSON serialization
    const response = {
      ...optionsData,
      chains: Object.fromEntries(optionsData.chains),
      impliedVolatilitySkew: Object.fromEntries(optionsData.impliedVolatilitySkew)
    };
    
    res.json(response);
  } catch (error) {
    console.error('Error fetching options chain:', error);
    res.status(500).json({ 
      error: 'Failed to fetch options chain',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Get unusual options activity with scoring
router.get('/options/:symbol/unusual', async (req: Request, res: Response) => {
  try {
    const { symbol } = req.params;
    const { minScore = 5 } = req.query;
    
    if (!symbol) {
      return res.status(400).json({ error: 'Symbol is required' });
    }
    
    const optionsData = await scraper.getOptionsData(symbol.toUpperCase());
    const stockData = await scraper.getStockData(symbol.toUpperCase());
    
    // Filter by minimum score
    const filteredActivity = optionsData.unusualActivity.filter(
      activity => activity.score >= Number(minScore)
    );
    
    // Add smart money analysis for each unusual activity
    const enhancedActivity = filteredActivity.map(activity => {
      const flow = optionsTracker.analyzeFlow(
        activity.contract,
        symbol.toUpperCase(),
        stockData.price
      );
      
      const smartMoney = optionsTracker.identifySmartMoney(flow);
      const historical = optionsTracker.compareToHistory(
        symbol.toUpperCase(),
        activity.contract,
        stockData.price
      );
      
      return {
        ...activity,
        smartMoneyIndicators: smartMoney,
        historicalComparison: historical,
        timestamp: new Date().toISOString()
      };
    });
    
    res.json({
      symbol: symbol.toUpperCase(),
      currentPrice: stockData.price,
      unusualActivity: enhancedActivity,
      aggregateMetrics: optionsData.aggregateMetrics
    });
  } catch (error) {
    console.error('Error fetching unusual activity:', error);
    res.status(500).json({ 
      error: 'Failed to fetch unusual activity',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Get real-time options flow (last 100 trades)
router.get('/options/:symbol/flow', async (req: Request, res: Response) => {
  try {
    const { symbol } = req.params;
    const { limit = 100 } = req.query;
    
    if (!symbol) {
      return res.status(400).json({ error: 'Symbol is required' });
    }
    
    const upperSymbol = symbol.toUpperCase();
    
    // Get cached flow or fetch new
    let flows = flowCache.get(upperSymbol) || [];
    
    // If no cached flow, generate from current options data
    if (flows.length === 0) {
      const optionsData = await scraper.getOptionsData(upperSymbol);
      const stockData = await scraper.getStockData(upperSymbol);
      
      // Convert high-volume contracts to flow
      for (const [expiration, contracts] of optionsData.chains.entries()) {
        const highVolumeContracts = contracts
          .filter(c => c.volume > 100)
          .sort((a, b) => b.volume - a.volume)
          .slice(0, 10);
        
        for (const contract of highVolumeContracts) {
          const flow = optionsTracker.analyzeFlow(
            contract,
            upperSymbol,
            stockData.price,
            flows
          );
          flows.push(flow);
        }
      }
      
      // Cache the flows
      flowCache.set(upperSymbol, flows.slice(-MAX_FLOW_CACHE));
    }
    
    // Detect patterns in recent flow
    const patterns = optionsTracker.detectPatterns(upperSymbol, flows);
    
    // Return limited flow
    const limitedFlow = flows.slice(-Number(limit));
    
    res.json({
      symbol: upperSymbol,
      flowCount: limitedFlow.length,
      flows: limitedFlow.map(f => ({
        timestamp: f.timestamp,
        strike: f.contract.strike,
        type: f.contract.type,
        expiration: f.contract.expiration,
        volume: f.contract.volume,
        openInterest: f.contract.openInterest,
        volumeOIRatio: f.contract.volumeOIRatio,
        premiumPaid: f.premiumPaid,
        executionType: f.executionType,
        aggressor: f.aggressor,
        unusualScore: f.unusualScore,
        bid: f.contract.bid,
        ask: f.contract.ask,
        last: f.contract.last,
        greeks: f.contract.greeks
      })),
      patterns,
      lastUpdate: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching options flow:', error);
    res.status(500).json({ 
      error: 'Failed to fetch options flow',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Get comprehensive options analysis with recommendations
router.get('/options/:symbol/analysis', async (req: Request, res: Response) => {
  try {
    const { symbol } = req.params;
    
    if (!symbol) {
      return res.status(400).json({ error: 'Symbol is required' });
    }
    
    const upperSymbol = symbol.toUpperCase();
    const [optionsData, stockData] = await Promise.all([
      scraper.getOptionsData(upperSymbol),
      scraper.getStockData(upperSymbol)
    ]);
    
    // Analyze flow patterns
    const flows = flowCache.get(upperSymbol) || [];
    const patterns = optionsTracker.detectPatterns(upperSymbol, flows);
    
    // Generate trading recommendations based on analysis
    const recommendations = generateRecommendations(
      optionsData,
      stockData,
      patterns
    );
    
    // Calculate risk metrics
    const riskMetrics = calculateRiskMetrics(optionsData, stockData);
    
    res.json({
      symbol: upperSymbol,
      currentPrice: stockData.price,
      analysis: {
        unusualActivityCount: optionsData.unusualActivity.length,
        topUnusualActivity: optionsData.unusualActivity.slice(0, 5),
        identifiedSpreads: optionsData.identifiedSpreads,
        patterns,
        aggregateMetrics: optionsData.aggregateMetrics,
        riskMetrics,
        recommendations
      },
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error generating options analysis:', error);
    res.status(500).json({ 
      error: 'Failed to generate options analysis',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Get market-wide unusual options activity
router.get('/market/unusual', async (req: Request, res: Response) => {
  try {
    const { limit = 20, minScore = 6 } = req.query;
    
    // Hot symbols to scan (in production, this would be more comprehensive)
    const symbols = ['SPY', 'QQQ', 'AAPL', 'TSLA', 'NVDA', 'AMD', 'META', 'AMZN', 'GOOGL', 'MSFT'];
    
    const symbolsData = new Map<string, OptionsData>();
    const allUnusual: Array<UnusualActivity & { symbol: string }> = [];
    
    // Fetch options data for all symbols
    await Promise.all(
      symbols.map(async symbol => {
        try {
          const optionsData = await scraper.getOptionsData(symbol);
          symbolsData.set(symbol, optionsData);
          
          // Collect unusual activity
          optionsData.unusualActivity
            .filter(u => u.score >= Number(minScore))
            .forEach(unusual => {
              allUnusual.push({ ...unusual, symbol });
            });
        } catch (error) {
          console.error(`Error fetching ${symbol}:`, error);
        }
      })
    );
    
    // Sort by score and limit
    allUnusual.sort((a, b) => b.score - a.score);
    const topUnusual = allUnusual.slice(0, Number(limit));
    
    // Get market-wide flow analysis
    const marketFlow = optionsTracker.getMarketWideUnusualActivity(symbolsData);
    
    res.json({
      marketSentiment: calculateMarketSentiment(marketFlow),
      topUnusualActivity: topUnusual.map(u => ({
        symbol: u.symbol,
        strike: u.contract.strike,
        type: u.contract.type,
        expiration: u.contract.expiration,
        score: u.score,
        volumeOIRatio: u.contract.volumeOIRatio,
        premiumPaid: u.contract.premiumPaid,
        flags: u.flags,
        smartMoneyConfidence: u.smartMoneyConfidence,
        potentialStrategy: u.potentialStrategy
      })),
      marketFlow: marketFlow.slice(0, 10),
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching market unusual activity:', error);
    res.status(500).json({ 
      error: 'Failed to fetch market unusual activity',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Helper functions

function generateRecommendations(
  optionsData: OptionsData,
  stockData: any,
  patterns: PatternDetection[]
): any[] {
  const recommendations = [];
  
  // Recommendation based on put/call ratio
  if (optionsData.aggregateMetrics.putCallRatio > 1.5) {
    recommendations.push({
      type: 'warning',
      message: 'High put/call ratio indicates bearish sentiment',
      action: 'Consider protective puts or reducing long exposure'
    });
  } else if (optionsData.aggregateMetrics.putCallRatio < 0.5) {
    recommendations.push({
      type: 'opportunity',
      message: 'Low put/call ratio indicates bullish sentiment',
      action: 'Consider call spreads or long positions'
    });
  }
  
  // Recommendation based on unusual activity
  const extremeActivity = optionsData.unusualActivity.filter(u => u.score >= 8);
  if (extremeActivity.length > 0) {
    const bullishCount = extremeActivity.filter(u => u.contract.type === 'call').length;
    const bearishCount = extremeActivity.filter(u => u.contract.type === 'put').length;
    
    if (bullishCount > bearishCount) {
      recommendations.push({
        type: 'signal',
        message: `${bullishCount} extreme bullish bets detected`,
        action: 'Monitor for breakout above resistance levels'
      });
    } else if (bearishCount > bullishCount) {
      recommendations.push({
        type: 'signal',
        message: `${bearishCount} extreme bearish bets detected`,
        action: 'Monitor for breakdown below support levels'
      });
    }
  }
  
  // Recommendation based on patterns
  const sweeps = patterns.filter(p => p.type === 'sweep');
  if (sweeps.length > 0) {
    recommendations.push({
      type: 'alert',
      message: `${sweeps.length} sweep patterns detected`,
      action: 'Possible institutional positioning - follow the smart money'
    });
  }
  
  // IV-based recommendation
  if (optionsData.aggregateMetrics.averageIV > 0.6) {
    recommendations.push({
      type: 'volatility',
      message: 'High implied volatility across the chain',
      action: 'Consider selling premium strategies (covered calls, cash-secured puts)'
    });
  }
  
  return recommendations;
}

function calculateRiskMetrics(optionsData: OptionsData, stockData: any): any {
  // Calculate max pain (strike with most open interest)
  let maxPainStrike = 0;
  let maxOI = 0;
  
  for (const contracts of optionsData.chains.values()) {
    const strikeOI = new Map<number, number>();
    
    for (const contract of contracts) {
      const current = strikeOI.get(contract.strike) || 0;
      strikeOI.set(contract.strike, current + contract.openInterest);
    }
    
    for (const [strike, oi] of strikeOI.entries()) {
      if (oi > maxOI) {
        maxOI = oi;
        maxPainStrike = strike;
      }
    }
  }
  
  // Calculate gamma exposure
  let netGamma = 0;
  for (const contracts of optionsData.chains.values()) {
    for (const contract of contracts) {
      const gamma = contract.greeks.gamma * contract.openInterest * 100;
      netGamma += contract.type === 'call' ? gamma : -gamma;
    }
  }
  
  return {
    maxPain: maxPainStrike,
    maxPainDistance: ((maxPainStrike - stockData.price) / stockData.price * 100).toFixed(2) + '%',
    netGammaExposure: netGamma,
    ivRank: calculateIVRank(optionsData.aggregateMetrics.averageIV),
    skewDirection: optionsData.aggregateMetrics.skewDirection,
    totalOpenInterest: optionsData.aggregateMetrics.totalOpenInterest,
    putCallRatio: optionsData.aggregateMetrics.putCallRatio
  };
}

function calculateIVRank(iv: number): string {
  if (iv < 0.2) return 'Very Low';
  if (iv < 0.3) return 'Low';
  if (iv < 0.5) return 'Normal';
  if (iv < 0.7) return 'High';
  return 'Very High';
}

function calculateMarketSentiment(marketFlow: MarketWideFlow[]): any {
  const bullishCount = marketFlow.filter(f => f.flowDirection === 'bullish').length;
  const bearishCount = marketFlow.filter(f => f.flowDirection === 'bearish').length;
  const totalPremium = marketFlow.reduce((sum, f) => sum + Math.abs(f.netPremium), 0);
  const netPremium = marketFlow.reduce((sum, f) => sum + f.netPremium, 0);
  
  let sentiment: string;
  if (netPremium > totalPremium * 0.2) {
    sentiment = 'Strongly Bullish';
  } else if (netPremium > 0) {
    sentiment = 'Bullish';
  } else if (netPremium < -totalPremium * 0.2) {
    sentiment = 'Strongly Bearish';
  } else if (netPremium < 0) {
    sentiment = 'Bearish';
  } else {
    sentiment = 'Neutral';
  }
  
  return {
    sentiment,
    bullishSymbols: bullishCount,
    bearishSymbols: bearishCount,
    netPremiumFlow: netPremium,
    totalPremiumFlow: totalPremium
  };
}

export default router;