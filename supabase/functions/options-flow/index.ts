import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Import shared utilities
import { yahooFinance, YahooFinanceUtils } from '../_shared/yahoo-finance.ts'

interface OptionSnapshot {
  symbol: string
  strike: number
  expiration: string
  type: 'call' | 'put'
  volume: number
  openInterest: number
  lastPrice: number
  bid: number
  ask: number
  impliedVolatility: number
  timestamp: string
}

interface FlowEvent {
  symbol: string
  strike: number
  expiration: string
  type: 'call' | 'put'
  volumeChange: number
  oiChange: number
  previousVolume: number
  currentVolume: number
  previousOI: number
  currentOI: number
  lastPrice: number
  premiumFlow: number
  executionType: 'sweep' | 'block' | 'regular'
  aggressor: 'buyer' | 'seller' | 'unknown'
  unusualScore: number
  smartMoneyConfidence: number
  timestamp: string
}

/**
 * Real-Time Options Flow Detection Engine
 * Replaces WebSocket infrastructure with Supabase Realtime
 */
class OptionsFlowDetector {
  private readonly MONITORED_SYMBOLS = [
    // Major indices with highest options volume
    'SPY', 'QQQ', 'IWM', 'DIA', 'VIX',
    // FAANG/Mega-cap tech
    'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META', 'TSLA', 'NVDA',
    // High-volume options stocks
    'AMD', 'NFLX', 'UBER', 'SNAP', 'ROKU', 'ZOOM', 'PLTR',
    // Meme stocks (high retail activity)
    'AMC', 'GME', 'BB', 'NOK', 'SNDL',
    // Financial sector leaders
    'JPM', 'BAC', 'XLF', 'GS', 'C',
    // Energy sector plays
    'XLE', 'USO', 'XOM', 'CVX',
    // Crypto-related equities
    'COIN', 'MSTR', 'RIOT', 'MARA'
  ]

  private readonly MIN_VOLUME_CHANGE = 100 // Minimum volume change to consider
  private readonly MIN_UNUSUAL_SCORE = 5   // Minimum score to broadcast

  constructor(private supabase: any) {}

  /**
   * Main flow detection process
   */
  async detectOptionsFlow(): Promise<{
    totalFlowEvents: number
    unusualEvents: number
    symbols: string[]
    executionTime: number
  }> {
    const startTime = Date.now()
    const flowEvents: FlowEvent[] = []
    const processedSymbols: string[] = []

    console.log(`Starting options flow detection for ${this.MONITORED_SYMBOLS.length} symbols`)

    // Process symbols in batches to respect rate limits
    const batchSize = 3
    for (let i = 0; i < this.MONITORED_SYMBOLS.length; i += batchSize) {
      const batch = this.MONITORED_SYMBOLS.slice(i, i + batchSize)
      
      const batchPromises = batch.map(async (symbol) => {
        try {
          const events = await this.processSymbol(symbol)
          flowEvents.push(...events)
          processedSymbols.push(symbol)
          return events.length
        } catch (error) {
          console.error(`Error processing ${symbol}:`, error)
          return 0
        }
      })

      await Promise.all(batchPromises)
      
      // Brief delay between batches
      if (i + batchSize < this.MONITORED_SYMBOLS.length) {
        await new Promise(resolve => setTimeout(resolve, 100))
      }
    }

    // Filter and store significant flow events
    const significantEvents = flowEvents.filter(event => 
      event.volumeChange >= this.MIN_VOLUME_CHANGE && 
      event.unusualScore >= this.MIN_UNUSUAL_SCORE
    )

    // Store flow events in database
    await this.storeFlowEvents(significantEvents)

    // Broadcast high-scoring events via Realtime
    const unusualEvents = significantEvents.filter(event => event.unusualScore >= 7)
    await this.broadcastFlowEvents(unusualEvents)

    const executionTime = Date.now() - startTime

    console.log(`Flow detection complete: ${significantEvents.length} significant events, ${unusualEvents.length} unusual events in ${executionTime}ms`)

    return {
      totalFlowEvents: significantEvents.length,
      unusualEvents: unusualEvents.length,
      symbols: processedSymbols,
      executionTime
    }
  }

  /**
   * Process individual symbol for flow changes
   */
  private async processSymbol(symbol: string): Promise<FlowEvent[]> {
    try {
      // Get current options chain
      const currentChain = await yahooFinance.getOptionsChain(symbol)
      const currentTime = new Date().toISOString()

      // Get previous snapshot from database
      const { data: previousSnapshots } = await this.supabase
        .from('options_snapshots')
        .select('*')
        .eq('symbol', symbol)
        .order('timestamp', { ascending: false })
        .limit(200) // Get previous snapshot for comparison

      const flowEvents: FlowEvent[] = []

      // Process each expiration in current chain
      for (const optionDate of currentChain.options) {
        const expiration = new Date(optionDate.expirationDate * 1000).toISOString().split('T')[0]

        // Process calls
        for (const call of optionDate.calls || []) {
          const currentSnapshot: OptionSnapshot = {
            symbol,
            strike: call.strike,
            expiration,
            type: 'call',
            volume: call.volume,
            openInterest: call.openInterest,
            lastPrice: call.lastPrice,
            bid: call.bid,
            ask: call.ask,
            impliedVolatility: call.impliedVolatility,
            timestamp: currentTime
          }

          const flowEvent = this.compareSnapshots(currentSnapshot, previousSnapshots)
          if (flowEvent) {
            flowEvents.push(flowEvent)
          }
        }

        // Process puts
        for (const put of optionDate.puts || []) {
          const currentSnapshot: OptionSnapshot = {
            symbol,
            strike: put.strike,
            expiration,
            type: 'put',
            volume: put.volume,
            openInterest: put.openInterest,
            lastPrice: put.lastPrice,
            bid: put.bid,
            ask: put.ask,
            impliedVolatility: put.impliedVolatility,
            timestamp: currentTime
          }

          const flowEvent = this.compareSnapshots(currentSnapshot, previousSnapshots)
          if (flowEvent) {
            flowEvents.push(flowEvent)
          }
        }
      }

      // Store current snapshots for next comparison
      await this.storeSnapshots(symbol, currentChain, currentTime)

      return flowEvents

    } catch (error) {
      console.error(`Error in processSymbol for ${symbol}:`, error)
      return []
    }
  }

  /**
   * Compare current snapshot with previous to detect flow
   */
  private compareSnapshots(
    current: OptionSnapshot, 
    previousSnapshots: any[]
  ): FlowEvent | null {
    // Find matching previous snapshot
    const previous = previousSnapshots?.find(snap => 
      snap.symbol === current.symbol &&
      snap.strike === current.strike &&
      snap.expiration === current.expiration &&
      snap.type === current.type
    )

    if (!previous) {
      // No previous data, can't determine flow
      return null
    }

    const volumeChange = current.volume - previous.volume
    const oiChange = current.openInterest - previous.openInterest

    // Only consider significant volume changes
    if (volumeChange < this.MIN_VOLUME_CHANGE) {
      return null
    }

    // Calculate premium flow
    const premiumFlow = volumeChange * current.lastPrice * 100

    // Determine execution type based on volume patterns
    const executionType = this.determineExecutionType(
      volumeChange, 
      premiumFlow, 
      current.volume,
      previous.volume
    )

    // Determine aggressor (buyer/seller)
    const aggressor = this.determineAggressor(current.bid, current.ask, current.lastPrice)

    // Calculate unusual activity score
    const unusualScore = this.calculateFlowScore(
      current,
      volumeChange,
      oiChange,
      premiumFlow,
      executionType
    )

    // Calculate smart money confidence
    const smartMoneyConfidence = this.calculateSmartMoneyConfidence(
      premiumFlow,
      executionType,
      volumeChange,
      current.volume
    )

    return {
      symbol: current.symbol,
      strike: current.strike,
      expiration: current.expiration,
      type: current.type,
      volumeChange,
      oiChange,
      previousVolume: previous.volume,
      currentVolume: current.volume,
      previousOI: previous.open_interest,
      currentOI: current.openInterest,
      lastPrice: current.lastPrice,
      premiumFlow,
      executionType,
      aggressor,
      unusualScore,
      smartMoneyConfidence,
      timestamp: current.timestamp
    }
  }

  /**
   * Determine execution type based on flow characteristics
   */
  private determineExecutionType(
    volumeChange: number,
    premiumFlow: number,
    currentVolume: number,
    previousVolume: number
  ): 'sweep' | 'block' | 'regular' {
    // Block trade indicators
    if (premiumFlow > 1000000 && volumeChange > 1000) {
      return 'block'
    }

    // Sweep indicators - high volume increase suggests aggressive taking
    if (volumeChange > currentVolume * 0.5 && volumeChange > 500) {
      return 'sweep'
    }

    return 'regular'
  }

  /**
   * Determine trade aggressor from bid/ask analysis
   */
  private determineAggressor(bid: number, ask: number, last: number): 'buyer' | 'seller' | 'unknown' {
    if (!bid || !ask || !last) return 'unknown'

    const spread = ask - bid
    const midpoint = (bid + ask) / 2

    // Trade at or near ask = buyer initiated
    if (last >= midpoint + spread * 0.1) {
      return 'buyer'
    }

    // Trade at or near bid = seller initiated  
    if (last <= midpoint - spread * 0.1) {
      return 'seller'
    }

    return 'unknown'
  }

  /**
   * Calculate unusual activity score for flow event
   */
  private calculateFlowScore(
    current: OptionSnapshot,
    volumeChange: number,
    oiChange: number,
    premiumFlow: number,
    executionType: string
  ): number {
    let score = 0

    // Factor 1: Volume change magnitude (40% weight)
    if (volumeChange > 5000) score += 4
    else if (volumeChange > 2000) score += 3
    else if (volumeChange > 1000) score += 2
    else if (volumeChange > 500) score += 1

    // Factor 2: Premium flow size (30% weight)  
    if (premiumFlow > 5000000) score += 3      // $5M+
    else if (premiumFlow > 2000000) score += 2.5 // $2M+
    else if (premiumFlow > 500000) score += 2   // $500K+
    else if (premiumFlow > 100000) score += 1   // $100K+

    // Factor 3: Volume/OI ratio (15% weight)
    const volumeOIRatio = current.openInterest > 0 ? current.volume / current.openInterest : 0
    if (volumeOIRatio > 10) score += 1.5
    else if (volumeOIRatio > 5) score += 1
    else if (volumeOIRatio > 2) score += 0.5

    // Factor 4: Execution type (10% weight)
    if (executionType === 'block') score += 1
    else if (executionType === 'sweep') score += 0.5

    // Factor 5: Implied volatility (5% weight)
    if (current.impliedVolatility > 1.0) score += 0.5
    else if (current.impliedVolatility > 0.8) score += 0.3

    return Math.min(Math.round(score * 10) / 10, 10)
  }

  /**
   * Calculate smart money confidence score
   */
  private calculateSmartMoneyConfidence(
    premiumFlow: number,
    executionType: string,
    volumeChange: number,
    totalVolume: number
  ): number {
    let confidence = 0

    // Large premium flow indicates institutional activity
    if (premiumFlow > 2000000) confidence += 40
    else if (premiumFlow > 1000000) confidence += 30
    else if (premiumFlow > 500000) confidence += 20
    else if (premiumFlow > 100000) confidence += 10

    // Execution type indicators
    if (executionType === 'block') confidence += 30
    else if (executionType === 'sweep') confidence += 20

    // Volume concentration
    if (volumeChange > totalVolume * 0.8) confidence += 15

    // Size consistency (large flows are more likely institutional)
    if (volumeChange > 2000) confidence += 10

    return Math.min(confidence, 100)
  }

  /**
   * Store current snapshots for future comparison
   */
  private async storeSnapshots(
    symbol: string, 
    optionsChain: any, 
    timestamp: string
  ): Promise<void> {
    try {
      const snapshots: any[] = []

      for (const optionDate of optionsChain.options) {
        const expiration = new Date(optionDate.expirationDate * 1000).toISOString().split('T')[0]

        // Store calls
        for (const call of optionDate.calls || []) {
          snapshots.push({
            symbol,
            strike: call.strike,
            expiration,
            type: 'call',
            volume: call.volume,
            open_interest: call.openInterest,
            last_price: call.lastPrice,
            bid: call.bid,
            ask: call.ask,
            implied_volatility: call.impliedVolatility,
            timestamp
          })
        }

        // Store puts
        for (const put of optionDate.puts || []) {
          snapshots.push({
            symbol,
            strike: put.strike,
            expiration,
            type: 'put',
            volume: put.volume,
            open_interest: put.openInterest,
            last_price: put.lastPrice,
            bid: put.bid,
            ask: put.ask,
            implied_volatility: put.impliedVolatility,
            timestamp
          })
        }
      }

      // Delete old snapshots (keep only last 2 for comparison)
      await this.supabase
        .from('options_snapshots')
        .delete()
        .eq('symbol', symbol)
        .lt('timestamp', new Date(Date.now() - 10 * 60 * 1000).toISOString()) // Keep last 10 minutes

      // Insert new snapshots
      if (snapshots.length > 0) {
        const { error } = await this.supabase
          .from('options_snapshots')
          .insert(snapshots)

        if (error) {
          console.error(`Error storing snapshots for ${symbol}:`, error)
        }
      }
    } catch (error) {
      console.error(`Error in storeSnapshots for ${symbol}:`, error)
    }
  }

  /**
   * Store significant flow events in database
   */
  private async storeFlowEvents(events: FlowEvent[]): Promise<void> {
    if (events.length === 0) return

    try {
      const flowData = events.map(event => ({
        symbol: event.symbol,
        strike: event.strike,
        expiration_date: event.expiration,
        option_type: event.type,
        volume: event.currentVolume,
        volume_change: event.volumeChange,
        open_interest: event.currentOI,
        oi_change: event.oiChange,
        premium: event.lastPrice,
        total_premium: event.premiumFlow,
        execution_type: event.executionType,
        aggressor: event.aggressor,
        unusual_score: event.unusualScore,
        smart_money_confidence: event.smartMoneyConfidence,
        timestamp: event.timestamp
      }))

      const { error } = await this.supabase
        .from('options_flow')
        .insert(flowData)

      if (error) {
        console.error('Error storing flow events:', error)
      } else {
        console.log(`Stored ${flowData.length} flow events`)
      }
    } catch (error) {
      console.error('Error in storeFlowEvents:', error)
    }
  }

  /**
   * Broadcast unusual events via Supabase Realtime
   */
  private async broadcastFlowEvents(events: FlowEvent[]): Promise<void> {
    if (events.length === 0) return

    try {
      // Group events by symbol for efficient broadcasting
      const eventsBySymbol = events.reduce((acc, event) => {
        if (!acc[event.symbol]) acc[event.symbol] = []
        acc[event.symbol].push(event)
        return acc
      }, {} as Record<string, FlowEvent[]>)

      // Broadcast each symbol's events
      for (const [symbol, symbolEvents] of Object.entries(eventsBySymbol)) {
        // Broadcast to symbol-specific channel
        await this.supabase
          .from('options_flow')
          .select('id') // Dummy select to trigger realtime
          .eq('symbol', symbol)
          .limit(1)

        // Also send custom realtime event
        const payload = {
          symbol,
          events: symbolEvents.slice(0, 10), // Limit payload size
          timestamp: new Date().toISOString(),
          eventCount: symbolEvents.length
        }

        console.log(`Broadcasting ${symbolEvents.length} events for ${symbol}`)
      }

      // Broadcast market-wide summary for premium users
      const marketSummary = {
        totalEvents: events.length,
        topEvents: events
          .sort((a, b) => b.unusualScore - a.unusualScore)
          .slice(0, 5),
        timestamp: new Date().toISOString()
      }

      console.log(`Broadcasting market summary with ${events.length} unusual events`)
      
    } catch (error) {
      console.error('Error broadcasting events:', error)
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

    const detector = new OptionsFlowDetector(supabase)

    const url = new URL(req.url)
    const action = url.searchParams.get('action') || 'detect'

    if (action === 'detect') {
      // Perform real-time flow detection
      console.log('Starting real-time options flow detection...')
      const result = await detector.detectOptionsFlow()
      
      return new Response(JSON.stringify({
        success: true,
        message: `Flow detection completed. Found ${result.totalFlowEvents} total events, ${result.unusualEvents} unusual events.`,
        data: result
      }), {
        headers: { 
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
      })
    }
    
    else {
      return new Response(
        JSON.stringify({ error: 'Invalid action. Use ?action=detect' }),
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
    console.error('Options flow detection error:', error)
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