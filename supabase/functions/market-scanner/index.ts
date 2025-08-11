import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Import the shared Yahoo Finance module
import { yahooFinance, YahooFinanceUtils } from '../_shared/yahoo-finance.ts'

interface MarketScanResult {
  symbol: string
  currentPrice: number
  unusualActivityCount: number
  topUnusualScore: number
  totalPremium: number
  dominantPattern: string
  sentiment: 'bullish' | 'bearish' | 'neutral'
  riskLevel: 'low' | 'medium' | 'high'
  scanTimestamp: string
}

/**
 * Market Scanner Edge Function
 * Scans multiple symbols for unusual options activity and market-wide patterns
 */
class MarketScanner {
  private readonly SCAN_SYMBOLS = [
    // Major indices
    'SPY', 'QQQ', 'IWM', 'DIA',
    // FAANG/Tech
    'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META', 'TSLA', 'NVDA', 'AMD',
    // Financial
    'JPM', 'BAC', 'XLF', 'GS', 'MS',
    // Energy
    'XLE', 'XOM', 'CVX', 'COP',
    // Healthcare
    'XLV', 'JNJ', 'PFE', 'UNH',
    // Consumer
    'XLY', 'HD', 'MCD', 'COST',
    // Meme stocks (high retail activity)
    'AMC', 'GME', 'PLTR', 'BB',
    // Crypto-related
    'COIN', 'MSTR', 'RIOT', 'MARA',
    // Popular options plays
    'UBER', 'SNAP', 'ROKU', 'ZOOM', 'NFLX', 'DIS', 'BA', 'F', 'GE'
  ]

  constructor(private supabase: any) {}

  /**
   * Scan all symbols for unusual options activity
   */
  async scanMarket(): Promise<MarketScanResult[]> {
    const results: MarketScanResult[] = []
    const batchSize = 5 // Process in small batches to avoid rate limits
    
    console.log(`Starting market scan of ${this.SCAN_SYMBOLS.length} symbols`)

    for (let i = 0; i < this.SCAN_SYMBOLS.length; i += batchSize) {
      const batch = this.SCAN_SYMBOLS.slice(i, i + batchSize)
      
      const batchPromises = batch.map(async (symbol) => {
        try {
          return await this.scanSymbol(symbol)
        } catch (error) {
          console.error(`Error scanning ${symbol}:`, error)
          return null
        }
      })

      const batchResults = await Promise.all(batchPromises)
      results.push(...batchResults.filter(result => result !== null) as MarketScanResult[])
      
      // Small delay between batches to respect rate limits
      if (i + batchSize < this.SCAN_SYMBOLS.length) {
        await new Promise(resolve => setTimeout(resolve, 200))
      }
    }

    // Sort by top unusual score
    results.sort((a, b) => b.topUnusualScore - a.topUnusualScore)
    
    // Store scan results in database
    await this.storeScanResults(results)
    
    console.log(`Market scan complete. Found ${results.length} results`)
    return results
  }

  /**
   * Scan individual symbol for unusual activity
   */
  private async scanSymbol(symbol: string): Promise<MarketScanResult | null> {
    try {
      // Get stock data first
      const stockQuote = await yahooFinance.getStockQuote(symbol)
      
      // Get options chain data
      const optionsChain = await yahooFinance.getOptionsChain(symbol)
      
      if (!optionsChain.options || optionsChain.options.length === 0) {
        return null // No options data available
      }

      // Analyze options for unusual activity
      const analysis = this.analyzeOptionsActivity(
        symbol, 
        stockQuote.regularMarketPrice, 
        optionsChain
      )

      if (analysis.unusualActivityCount === 0) {
        return null // No unusual activity detected
      }

      return {
        symbol,
        currentPrice: stockQuote.regularMarketPrice,
        unusualActivityCount: analysis.unusualActivityCount,
        topUnusualScore: analysis.topUnusualScore,
        totalPremium: analysis.totalPremium,
        dominantPattern: analysis.dominantPattern,
        sentiment: analysis.sentiment,
        riskLevel: analysis.riskLevel,
        scanTimestamp: new Date().toISOString()
      }
    } catch (error) {
      console.error(`Error in scanSymbol for ${symbol}:`, error)
      return null
    }
  }

  /**
   * Analyze options activity for unusual patterns
   */
  private analyzeOptionsActivity(symbol: string, currentPrice: number, optionsChain: any) {
    let unusualActivityCount = 0
    let topUnusualScore = 0
    let totalPremium = 0
    const patterns: string[] = []
    let callVolume = 0
    let putVolume = 0
    let callPremium = 0
    let putPremium = 0

    // Analyze all options contracts
    for (const optionDate of optionsChain.options) {
      // Process calls
      for (const call of optionDate.calls || []) {
        const analysis = this.analyzeContract(call, 'call', currentPrice)
        if (analysis.isUnusual) {
          unusualActivityCount++
          topUnusualScore = Math.max(topUnusualScore, analysis.score)
          totalPremium += analysis.premium
          if (analysis.patterns.length > 0) {
            patterns.push(...analysis.patterns)
          }
        }
        callVolume += call.volume || 0
        callPremium += (call.volume || 0) * (call.lastPrice || 0) * 100
      }

      // Process puts
      for (const put of optionDate.puts || []) {
        const analysis = this.analyzeContract(put, 'put', currentPrice)
        if (analysis.isUnusual) {
          unusualActivityCount++
          topUnusualScore = Math.max(topUnusualScore, analysis.score)
          totalPremium += analysis.premium
          if (analysis.patterns.length > 0) {
            patterns.push(...analysis.patterns)
          }
        }
        putVolume += put.volume || 0
        putPremium += (put.volume || 0) * (put.lastPrice || 0) * 100
      }
    }

    // Determine dominant pattern
    const patternCounts = patterns.reduce((acc, pattern) => {
      acc[pattern] = (acc[pattern] || 0) + 1
      return acc
    }, {} as Record<string, number>)

    const dominantPattern = Object.entries(patternCounts)
      .sort(([,a], [,b]) => b - a)[0]?.[0] || 'none'

    // Determine sentiment
    const totalCallPremium = callPremium
    const totalPutPremium = putPremium
    const netPremium = totalCallPremium - totalPutPremium
    const totalMarketPremium = totalCallPremium + totalPutPremium

    let sentiment: 'bullish' | 'bearish' | 'neutral'
    if (netPremium > totalMarketPremium * 0.2) {
      sentiment = 'bullish'
    } else if (netPremium < -totalMarketPremium * 0.2) {
      sentiment = 'bearish'
    } else {
      sentiment = 'neutral'
    }

    // Determine risk level
    let riskLevel: 'low' | 'medium' | 'high'
    if (topUnusualScore >= 8 || totalPremium > 5000000) {
      riskLevel = 'high'
    } else if (topUnusualScore >= 6 || totalPremium > 1000000) {
      riskLevel = 'medium'
    } else {
      riskLevel = 'low'
    }

    return {
      unusualActivityCount,
      topUnusualScore,
      totalPremium,
      dominantPattern,
      sentiment,
      riskLevel
    }
  }

  /**
   * Analyze individual option contract
   */
  private analyzeContract(contract: any, type: 'call' | 'put', currentPrice: number) {
    const volume = contract.volume || 0
    const openInterest = contract.openInterest || 1
    const lastPrice = contract.lastPrice || 0
    const strike = contract.strike || 0
    const impliedVolatility = contract.impliedVolatility || 0

    // Calculate metrics
    const volumeOIRatio = volume / openInterest
    const premium = volume * lastPrice * 100
    const moneyness = YahooFinanceUtils.calculateMoneyness(strike, currentPrice, type)

    let score = 0
    const patterns: string[] = []
    
    // Scoring factors (simplified version of the original algorithm)
    
    // Factor 1: Volume/OI Ratio
    if (volumeOIRatio > 10 && volume > 500) {
      score += 4
      patterns.push('EXTREME_V_OI')
    } else if (volumeOIRatio > 5 && volume > 200) {
      score += 3
      patterns.push('HIGH_V_OI')
    } else if (volumeOIRatio > 2 && volume > 100) {
      score += 2
    }

    // Factor 2: Premium Size
    if (premium > 2000000) { // $2M+
      score += 3
      patterns.push('BLOCK_TRADE')
    } else if (premium > 500000) { // $500K+
      score += 2
      patterns.push('LARGE_PREMIUM')
    } else if (premium > 100000) { // $100K+
      score += 1
    }

    // Factor 3: Moneyness
    if (moneyness.moneyness === 'OTM' && Math.abs(moneyness.percentFromMoney) > 15) {
      score += 1
      patterns.push('FAR_OTM')
    }

    // Factor 4: High IV
    if (impliedVolatility > 1.0) {
      score += 2
      patterns.push('EXTREME_IV')
    } else if (impliedVolatility > 0.6) {
      score += 1
      patterns.push('HIGH_IV')
    }

    // Factor 5: High volume threshold
    if (volume > 5000) {
      score += 2
      patterns.push('HIGH_VOLUME')
    } else if (volume > 1000) {
      score += 1
    }

    const isUnusual = score >= 5 // Threshold for unusual activity
    
    return {
      isUnusual,
      score: Math.min(score, 10),
      premium,
      patterns
    }
  }

  /**
   * Store scan results in database
   */
  private async storeScanResults(results: MarketScanResult[]): Promise<void> {
    try {
      // Store in market_scan_results table
      const scanData = results.map(result => ({
        symbol: result.symbol,
        current_price: result.currentPrice,
        unusual_activity_count: result.unusualActivityCount,
        top_unusual_score: result.topUnusualScore,
        total_premium: result.totalPremium,
        dominant_pattern: result.dominantPattern,
        sentiment: result.sentiment,
        risk_level: result.riskLevel,
        scan_timestamp: result.scanTimestamp
      }))

      const { error } = await this.supabase
        .from('market_scan_results')
        .insert(scanData)

      if (error) {
        console.error('Error storing scan results:', error)
      }

      // Also update market-wide cache for quick access
      await this.supabase
        .from('market_data_cache')
        .upsert({
          cache_key: 'market_scan_latest',
          symbol: 'MARKET',
          data: {
            results: results.slice(0, 50), // Top 50 results
            scanTime: new Date().toISOString(),
            totalSymbolsScanned: this.SCAN_SYMBOLS.length,
            totalUnusualActivity: results.reduce((sum, r) => sum + r.unusualActivityCount, 0)
          },
          user_tier: 'system',
          expires_at: new Date(Date.now() + 300000).toISOString() // 5 minutes
        })

      console.log(`Stored ${results.length} scan results in database`)
    } catch (error) {
      console.error('Error in storeScanResults:', error)
    }
  }

  /**
   * Send alerts for high-scoring unusual activity
   */
  private async sendAlerts(results: MarketScanResult[]): Promise<void> {
    const highRiskResults = results.filter(r => r.riskLevel === 'high' && r.topUnusualScore >= 8)
    
    if (highRiskResults.length === 0) return

    try {
      // Get users who want market-wide alerts
      const { data: alertUsers } = await this.supabase
        .from('alert_configs')
        .select('user_id, email_alerts, webhook_url')
        .eq('active', true)
        .is('symbol', null) // Market-wide alerts

      for (const user of alertUsers || []) {
        const alertData = {
          user_id: user.user_id,
          alert_type: 'market_scan',
          symbol: 'MARKET',
          message: `🚨 Market Alert: ${highRiskResults.length} high-risk unusual activity detected`,
          data: {
            results: highRiskResults.slice(0, 10), // Top 10
            scanTime: new Date().toISOString()
          }
        }

        // Store alert in database
        await this.supabase
          .from('user_alerts')
          .insert(alertData)

        // TODO: Send email/webhook notifications based on user preferences
        // if (user.email_alerts) {
        //   await sendEmailAlert(user.user_id, alertData)
        // }
        // if (user.webhook_url) {
        //   await sendWebhookAlert(user.webhook_url, alertData)
        // }
      }
    } catch (error) {
      console.error('Error sending alerts:', error)
    }
  }

  /**
   * Get latest scan results
   */
  async getLatestScanResults(limit = 50): Promise<MarketScanResult[]> {
    try {
      const { data, error } = await this.supabase
        .from('market_scan_results')
        .select('*')
        .order('scan_timestamp', { ascending: false })
        .limit(limit)

      if (error) {
        console.error('Error getting latest scan results:', error)
        return []
      }

      return (data || []).map(row => ({
        symbol: row.symbol,
        currentPrice: row.current_price,
        unusualActivityCount: row.unusual_activity_count,
        topUnusualScore: row.top_unusual_score,
        totalPremium: row.total_premium,
        dominantPattern: row.dominant_pattern,
        sentiment: row.sentiment,
        riskLevel: row.risk_level,
        scanTimestamp: row.scan_timestamp
      }))
    } catch (error) {
      console.error('Error in getLatestScanResults:', error)
      return []
    }
  }
}

serve(async (req) => {
  // Handle CORS
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
        'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      },
    })
  }

  try {
    // Initialize Supabase client
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const supabase = createClient(supabaseUrl, supabaseServiceRoleKey)

    const scanner = new MarketScanner(supabase)

    const url = new URL(req.url)
    const action = url.searchParams.get('action') || 'scan'

    if (action === 'scan') {
      // Perform market scan
      console.log('Starting scheduled market scan...')
      const results = await scanner.scanMarket()
      
      return new Response(JSON.stringify({
        success: true,
        message: `Market scan completed. Found ${results.length} symbols with unusual activity.`,
        results: results.slice(0, 20), // Return top 20
        scanTime: new Date().toISOString()
      }), {
        headers: { 
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
      })
    }
    
    else if (action === 'latest') {
      // Get latest scan results
      const limit = parseInt(url.searchParams.get('limit') || '50')
      const results = await scanner.getLatestScanResults(limit)
      
      return new Response(JSON.stringify({
        results,
        count: results.length
      }), {
        headers: { 
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
      })
    }
    
    else {
      return new Response(
        JSON.stringify({ error: 'Invalid action. Use ?action=scan or ?action=latest' }),
        {
          status: 400,
          headers: { 
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*'
          },
        },
      )
    }

  } catch (error) {
    console.error('Market scanner error:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error', message: error.message }),
      {
        status: 500,
        headers: { 
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
      },
    )
  }
})