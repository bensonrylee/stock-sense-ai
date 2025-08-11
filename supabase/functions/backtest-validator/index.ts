import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Import shared utilities
import { yahooFinance } from '../_shared/yahoo-finance.ts'

interface SignalOutcome {
  activityId: string
  symbol: string
  signalDate: string
  signalPrice: number
  strike: number
  optionType: 'call' | 'put'
  unusualScore: number
  premiumPaid: number
  executionType: string
  daysToExpiration: number
  
  // Price tracking
  price1Day?: number
  price3Day?: number  
  price7Day?: number
  price30Day?: number
  
  // Calculated outcomes
  return1Day?: number
  return3Day?: number
  return7Day?: number
  return30Day?: number
  
  // Success metrics
  directionalCorrect1Day?: boolean
  directionalCorrect3Day?: boolean
  directionalCorrect7Day?: boolean
  directionalCorrect30Day?: boolean
  
  magnitude1Day?: number
  magnitude3Day?: number
  magnitude7Day?: number
  magnitude30Day?: number
  
  // Overall assessment
  overallOutcome?: 'success' | 'failure' | 'partial'
  accuracyScore?: number
  
  lastUpdated: string
}

interface BacktestMetrics {
  totalSignals: number
  
  // Accuracy rates by time horizon
  accuracy1Day: number
  accuracy3Day: number
  accuracy7Day: number
  accuracy30Day: number
  
  // Performance by score threshold
  highScoreAccuracy: number  // Score >= 8
  mediumScoreAccuracy: number // Score 6-7
  lowScoreAccuracy: number   // Score 5-6
  
  // Performance by execution type
  sweepAccuracy: number
  blockAccuracy: number
  regularAccuracy: number
  
  // Performance by option type
  callAccuracy: number
  putAccuracy: number
  
  // Average returns
  avgReturn1Day: number
  avgReturn3Day: number
  avgReturn7Day: number
  avgReturn30Day: number
  
  // Best/worst performers
  bestSignals: SignalOutcome[]
  worstSignals: SignalOutcome[]
  
  calculationDate: string
}

/**
 * Backtest Validator - Tracks actual outcomes of unusual activity signals
 * This validates the effectiveness of our algorithms in real market conditions
 */
class BacktestValidator {
  constructor(private supabase: any) {}

  /**
   * Main validation process
   */
  async validateSignals(): Promise<BacktestMetrics> {
    console.log('Starting backtest validation process...')
    
    // Get all unusual activity from the past 30 days that needs validation
    const signals = await this.getSignalsToValidate()
    console.log(`Found ${signals.length} signals to validate`)

    // Update price data for each signal
    const updatedSignals = await this.updateSignalPrices(signals)
    
    // Calculate outcomes for each signal
    const outcomes = this.calculateOutcomes(updatedSignals)
    
    // Store updated outcomes in database
    await this.storeOutcomes(outcomes)
    
    // Calculate aggregate metrics
    const metrics = this.calculateMetrics(outcomes)
    
    // Store metrics for reporting
    await this.storeMetrics(metrics)
    
    console.log(`Backtest validation complete. Overall 7-day accuracy: ${metrics.accuracy7Day.toFixed(1)}%`)
    
    return metrics
  }

  /**
   * Get signals that need validation or price updates
   */
  private async getSignalsToValidate(): Promise<any[]> {
    try {
      // Get unusual activity from past 30 days
      const thirtyDaysAgo = new Date()
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)

      const { data: activities, error } = await this.supabase
        .from('unusual_activity')
        .select(`
          id,
          symbol,
          detected_at,
          price_at_detection,
          premium_paid,
          unusual_score,
          execution_type,
          potential_strategy,
          price_1day,
          price_3day,
          price_7day,
          price_30day
        `)
        .gte('detected_at', thirtyDaysAgo.toISOString())
        .gte('unusual_score', 5) // Only validate significant signals
        .order('detected_at', { ascending: false })

      if (error) {
        console.error('Error fetching signals:', error)
        return []
      }

      return activities || []
    } catch (error) {
      console.error('Error in getSignalsToValidate:', error)
      return []
    }
  }

  /**
   * Update price data for signals
   */
  private async updateSignalPrices(signals: any[]): Promise<any[]> {
    const updatedSignals = []
    
    // Process in batches to avoid rate limits
    const batchSize = 5
    for (let i = 0; i < signals.length; i += batchSize) {
      const batch = signals.slice(i, i + batchSize)
      
      const batchPromises = batch.map(async (signal) => {
        try {
          return await this.updateSingleSignalPrices(signal)
        } catch (error) {
          console.error(`Error updating prices for signal ${signal.id}:`, error)
          return signal // Return original if update fails
        }
      })

      const batchResults = await Promise.all(batchPromises)
      updatedSignals.push(...batchResults)
      
      // Brief delay between batches
      if (i + batchSize < signals.length) {
        await new Promise(resolve => setTimeout(resolve, 200))
      }
    }

    return updatedSignals
  }

  /**
   * Update prices for a single signal
   */
  private async updateSingleSignalPrices(signal: any): Promise<any> {
    const signalDate = new Date(signal.detected_at)
    const now = new Date()
    
    // Calculate which price points we need to update
    const needs1Day = !signal.price_1day && this.daysSince(signalDate, now) >= 1
    const needs3Day = !signal.price_3day && this.daysSince(signalDate, now) >= 3
    const needs7Day = !signal.price_7day && this.daysSince(signalDate, now) >= 7
    const needs30Day = !signal.price_30day && this.daysSince(signalDate, now) >= 30

    if (!needs1Day && !needs3Day && !needs7Day && !needs30Day) {
      return signal // No updates needed
    }

    try {
      // Get current price
      const quote = await yahooFinance.getStockQuote(signal.symbol)
      const currentPrice = quote.regularMarketPrice

      // Prepare update object
      const updates: any = {}
      
      if (needs1Day) updates.price_1day = currentPrice
      if (needs3Day) updates.price_3day = currentPrice
      if (needs7Day) updates.price_7day = currentPrice
      if (needs30Day) updates.price_30day = currentPrice

      // Update database
      const { error } = await this.supabase
        .from('unusual_activity')
        .update(updates)
        .eq('id', signal.id)

      if (error) {
        console.error(`Error updating prices in database for ${signal.symbol}:`, error)
      }

      // Return updated signal
      return {
        ...signal,
        ...updates
      }

    } catch (error) {
      console.error(`Error fetching current price for ${signal.symbol}:`, error)
      return signal
    }
  }

  /**
   * Calculate days between two dates
   */
  private daysSince(startDate: Date, endDate: Date): number {
    const diffTime = endDate.getTime() - startDate.getTime()
    return Math.floor(diffTime / (1000 * 60 * 60 * 24))
  }

  /**
   * Calculate outcomes for all signals
   */
  private calculateOutcomes(signals: any[]): SignalOutcome[] {
    return signals.map(signal => this.calculateSingleOutcome(signal))
  }

  /**
   * Calculate outcome metrics for a single signal
   */
  private calculateSingleOutcome(signal: any): SignalOutcome {
    const signalPrice = signal.price_at_detection
    const outcome: SignalOutcome = {
      activityId: signal.id,
      symbol: signal.symbol,
      signalDate: signal.detected_at,
      signalPrice,
      strike: 0, // Would need to get from options_flow table
      optionType: signal.potential_strategy?.includes('call') ? 'call' : 'put',
      unusualScore: signal.unusual_score,
      premiumPaid: signal.premium_paid || 0,
      executionType: signal.execution_type || 'regular',
      daysToExpiration: 30, // Default, would calculate from actual expiration
      lastUpdated: new Date().toISOString()
    }

    // Calculate returns for each time horizon
    if (signal.price_1day && signalPrice) {
      outcome.price1Day = signal.price_1day
      outcome.return1Day = ((signal.price_1day - signalPrice) / signalPrice) * 100
      outcome.magnitude1Day = Math.abs(outcome.return1Day)
      outcome.directionalCorrect1Day = this.isDirectionallyCorrect(
        outcome.return1Day, 
        outcome.optionType
      )
    }

    if (signal.price_3day && signalPrice) {
      outcome.price3Day = signal.price_3day
      outcome.return3Day = ((signal.price_3day - signalPrice) / signalPrice) * 100
      outcome.magnitude3Day = Math.abs(outcome.return3Day)
      outcome.directionalCorrect3Day = this.isDirectionallyCorrect(
        outcome.return3Day, 
        outcome.optionType
      )
    }

    if (signal.price_7day && signalPrice) {
      outcome.price7Day = signal.price_7day
      outcome.return7Day = ((signal.price_7day - signalPrice) / signalPrice) * 100
      outcome.magnitude7Day = Math.abs(outcome.return7Day)
      outcome.directionalCorrect7Day = this.isDirectionallyCorrect(
        outcome.return7Day, 
        outcome.optionType
      )
    }

    if (signal.price_30day && signalPrice) {
      outcome.price30Day = signal.price_30day
      outcome.return30Day = ((signal.price_30day - signalPrice) / signalPrice) * 100
      outcome.magnitude30Day = Math.abs(outcome.return30Day)
      outcome.directionalCorrect30Day = this.isDirectionallyCorrect(
        outcome.return30Day, 
        outcome.optionType
      )
    }

    // Calculate overall outcome
    outcome.overallOutcome = this.assessOverallOutcome(outcome)
    outcome.accuracyScore = this.calculateAccuracyScore(outcome)

    return outcome
  }

  /**
   * Check if the price move was directionally correct for the option type
   */
  private isDirectionallyCorrect(returnPct: number, optionType: 'call' | 'put'): boolean {
    const threshold = 1.0 // Minimum 1% move to be considered correct
    
    if (optionType === 'call') {
      return returnPct > threshold
    } else {
      return returnPct < -threshold
    }
  }

  /**
   * Assess overall outcome of the signal
   */
  private assessOverallOutcome(outcome: SignalOutcome): 'success' | 'failure' | 'partial' {
    const correctMoves = [
      outcome.directionalCorrect1Day,
      outcome.directionalCorrect3Day,
      outcome.directionalCorrect7Day,
      outcome.directionalCorrect30Day
    ].filter(Boolean).length

    const totalMoves = [
      outcome.directionalCorrect1Day,
      outcome.directionalCorrect3Day,
      outcome.directionalCorrect7Day,
      outcome.directionalCorrect30Day
    ].filter(val => val !== undefined).length

    if (totalMoves === 0) return 'partial' // No data yet

    const accuracy = correctMoves / totalMoves

    if (accuracy >= 0.75) return 'success'
    if (accuracy >= 0.25) return 'partial'
    return 'failure'
  }

  /**
   * Calculate accuracy score (0-100)
   */
  private calculateAccuracyScore(outcome: SignalOutcome): number {
    let score = 0
    let weights = 0

    // Weight recent performance more heavily
    if (outcome.directionalCorrect1Day !== undefined) {
      score += outcome.directionalCorrect1Day ? 40 : 0
      weights += 40
    }
    if (outcome.directionalCorrect3Day !== undefined) {
      score += outcome.directionalCorrect3Day ? 30 : 0
      weights += 30
    }
    if (outcome.directionalCorrect7Day !== undefined) {
      score += outcome.directionalCorrect7Day ? 20 : 0
      weights += 20
    }
    if (outcome.directionalCorrect30Day !== undefined) {
      score += outcome.directionalCorrect30Day ? 10 : 0
      weights += 10
    }

    return weights > 0 ? Math.round(score / weights * 100) : 0
  }

  /**
   * Store outcomes in database
   */
  private async storeOutcomes(outcomes: SignalOutcome[]): Promise<void> {
    if (outcomes.length === 0) return

    try {
      // Store in signal_outcomes table
      const outcomeData = outcomes.map(outcome => ({
        activity_id: outcome.activityId,
        symbol: outcome.symbol,
        signal_date: outcome.signalDate,
        signal_price: outcome.signalPrice,
        option_type: outcome.optionType,
        unusual_score: outcome.unusualScore,
        premium_paid: outcome.premiumPaid,
        execution_type: outcome.executionType,
        
        price_1day: outcome.price1Day,
        price_3day: outcome.price3Day,
        price_7day: outcome.price7Day,
        price_30day: outcome.price30Day,
        
        return_1day: outcome.return1Day,
        return_3day: outcome.return3Day,
        return_7day: outcome.return7Day,
        return_30day: outcome.return30Day,
        
        directional_correct_1day: outcome.directionalCorrect1Day,
        directional_correct_3day: outcome.directionalCorrect3Day,
        directional_correct_7day: outcome.directionalCorrect7Day,
        directional_correct_30day: outcome.directionalCorrect30Day,
        
        overall_outcome: outcome.overallOutcome,
        accuracy_score: outcome.accuracyScore,
        last_updated: outcome.lastUpdated
      }))

      const { error } = await this.supabase
        .from('signal_outcomes')
        .upsert(outcomeData, {
          onConflict: 'activity_id'
        })

      if (error) {
        console.error('Error storing outcomes:', error)
      } else {
        console.log(`Stored ${outcomeData.length} signal outcomes`)
      }
    } catch (error) {
      console.error('Error in storeOutcomes:', error)
    }
  }

  /**
   * Calculate aggregate metrics
   */
  private calculateMetrics(outcomes: SignalOutcome[]): BacktestMetrics {
    const validOutcomes = outcomes.filter(o => o.accuracyScore !== undefined)
    
    // Calculate accuracy rates by time horizon
    const accuracy1Day = this.calculateAccuracy(outcomes, 'directionalCorrect1Day')
    const accuracy3Day = this.calculateAccuracy(outcomes, 'directionalCorrect3Day')
    const accuracy7Day = this.calculateAccuracy(outcomes, 'directionalCorrect7Day')
    const accuracy30Day = this.calculateAccuracy(outcomes, 'directionalCorrect30Day')

    // Performance by score threshold
    const highScoreOutcomes = outcomes.filter(o => o.unusualScore >= 8)
    const mediumScoreOutcomes = outcomes.filter(o => o.unusualScore >= 6 && o.unusualScore < 8)
    const lowScoreOutcomes = outcomes.filter(o => o.unusualScore >= 5 && o.unusualScore < 6)

    const highScoreAccuracy = this.calculateAccuracy(highScoreOutcomes, 'directionalCorrect7Day')
    const mediumScoreAccuracy = this.calculateAccuracy(mediumScoreOutcomes, 'directionalCorrect7Day')
    const lowScoreAccuracy = this.calculateAccuracy(lowScoreOutcomes, 'directionalCorrect7Day')

    // Performance by execution type
    const sweepAccuracy = this.calculateAccuracy(
      outcomes.filter(o => o.executionType === 'sweep'), 
      'directionalCorrect7Day'
    )
    const blockAccuracy = this.calculateAccuracy(
      outcomes.filter(o => o.executionType === 'block'), 
      'directionalCorrect7Day'
    )
    const regularAccuracy = this.calculateAccuracy(
      outcomes.filter(o => o.executionType === 'regular'), 
      'directionalCorrect7Day'
    )

    // Performance by option type
    const callAccuracy = this.calculateAccuracy(
      outcomes.filter(o => o.optionType === 'call'), 
      'directionalCorrect7Day'
    )
    const putAccuracy = this.calculateAccuracy(
      outcomes.filter(o => o.optionType === 'put'), 
      'directionalCorrect7Day'
    )

    // Average returns
    const avgReturn1Day = this.calculateAverageReturn(outcomes, 'return1Day')
    const avgReturn3Day = this.calculateAverageReturn(outcomes, 'return3Day')
    const avgReturn7Day = this.calculateAverageReturn(outcomes, 'return7Day')
    const avgReturn30Day = this.calculateAverageReturn(outcomes, 'return30Day')

    // Best and worst performers
    const sortedByAccuracy = [...validOutcomes].sort((a, b) => (b.accuracyScore || 0) - (a.accuracyScore || 0))
    const bestSignals = sortedByAccuracy.slice(0, 10)
    const worstSignals = sortedByAccuracy.slice(-10).reverse()

    return {
      totalSignals: outcomes.length,
      accuracy1Day,
      accuracy3Day,
      accuracy7Day,
      accuracy30Day,
      highScoreAccuracy,
      mediumScoreAccuracy,
      lowScoreAccuracy,
      sweepAccuracy,
      blockAccuracy,
      regularAccuracy,
      callAccuracy,
      putAccuracy,
      avgReturn1Day,
      avgReturn3Day,
      avgReturn7Day,
      avgReturn30Day,
      bestSignals,
      worstSignals,
      calculationDate: new Date().toISOString()
    }
  }

  /**
   * Calculate accuracy rate for a specific field
   */
  private calculateAccuracy(
    outcomes: SignalOutcome[], 
    field: keyof SignalOutcome
  ): number {
    const validOutcomes = outcomes.filter(o => o[field] !== undefined)
    if (validOutcomes.length === 0) return 0

    const correct = validOutcomes.filter(o => o[field] === true).length
    return (correct / validOutcomes.length) * 100
  }

  /**
   * Calculate average return for a specific time horizon
   */
  private calculateAverageReturn(
    outcomes: SignalOutcome[],
    field: keyof SignalOutcome
  ): number {
    const validReturns = outcomes
      .map(o => o[field] as number)
      .filter(r => r !== undefined && !isNaN(r))
    
    if (validReturns.length === 0) return 0

    return validReturns.reduce((sum, ret) => sum + ret, 0) / validReturns.length
  }

  /**
   * Store metrics in database
   */
  private async storeMetrics(metrics: BacktestMetrics): Promise<void> {
    try {
      const metricsData = {
        total_signals: metrics.totalSignals,
        accuracy_1day: metrics.accuracy1Day,
        accuracy_3day: metrics.accuracy3Day,
        accuracy_7day: metrics.accuracy7Day,
        accuracy_30day: metrics.accuracy30Day,
        high_score_accuracy: metrics.highScoreAccuracy,
        medium_score_accuracy: metrics.mediumScoreAccuracy,
        low_score_accuracy: metrics.lowScoreAccuracy,
        sweep_accuracy: metrics.sweepAccuracy,
        block_accuracy: metrics.blockAccuracy,
        regular_accuracy: metrics.regularAccuracy,
        call_accuracy: metrics.callAccuracy,
        put_accuracy: metrics.putAccuracy,
        avg_return_1day: metrics.avgReturn1Day,
        avg_return_3day: metrics.avgReturn3Day,
        avg_return_7day: metrics.avgReturn7Day,
        avg_return_30day: metrics.avgReturn30Day,
        best_signals: JSON.stringify(metrics.bestSignals.slice(0, 5)),
        worst_signals: JSON.stringify(metrics.worstSignals.slice(0, 5)),
        calculation_date: metrics.calculationDate
      }

      const { error } = await this.supabase
        .from('backtest_metrics')
        .insert(metricsData)

      if (error) {
        console.error('Error storing metrics:', error)
      } else {
        console.log('Stored backtest metrics successfully')
      }
    } catch (error) {
      console.error('Error in storeMetrics:', error)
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

    const validator = new BacktestValidator(supabase)

    const url = new URL(req.url)
    const action = url.searchParams.get('action') || 'validate'

    if (action === 'validate') {
      // Perform backtest validation
      console.log('Starting backtest validation...')
      const metrics = await validator.validateSignals()
      
      return new Response(JSON.stringify({
        success: true,
        message: `Backtest validation completed. Overall 7-day accuracy: ${metrics.accuracy7Day.toFixed(1)}%`,
        metrics
      }), {
        headers: { 
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
      })
    }
    
    else {
      return new Response(
        JSON.stringify({ error: 'Invalid action. Use ?action=validate' }),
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
    console.error('Backtest validation error:', error)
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