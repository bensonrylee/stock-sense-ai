import { supabaseAdmin } from '../lib/supabase';
import type { Database, Tables, Inserts } from '../lib/supabase';
import type { UnusualActivity, OptionContract } from '../scrapers/yahoo';

/**
 * Database service for handling persistent storage of options data
 */
export class DatabaseService {
  
  /**
   * Store unusual options activity in the database
   */
  async storeUnusualActivity(
    symbol: string,
    activity: UnusualActivity,
    currentPrice: number
  ): Promise<string | null> {
    try {
      // First, ensure the stock exists in our database
      await this.upsertStock(symbol, currentPrice);
      
      const unusualActivityData: Inserts<'unusual_activity'> = {
        symbol: symbol.toUpperCase(),
        volume_oi_ratio: activity.contract.volumeOIRatio,
        premium_paid: activity.contract.premiumPaid,
        unusual_score: activity.score,
        smart_money_confidence: activity.smartMoneyConfidence,
        volume_multiple: activity.volumeMultiple,
        execution_type: this.mapExecutionType(activity.flags),
        aggressor: 'unknown', // Would be determined from actual trade data
        potential_strategy: activity.potentialStrategy,
        flags: activity.flags,
        historical_context: activity.historicalContext,
        price_at_detection: currentPrice
      };
      
      const { data, error } = await supabaseAdmin
        .from('unusual_activity')
        .insert(unusualActivityData)
        .select('id')
        .single();
      
      if (error) {
        console.error('Error storing unusual activity:', error);
        return null;
      }
      
      return data.id;
    } catch (error) {
      console.error('Database error storing unusual activity:', error);
      return null;
    }
  }
  
  /**
   * Store options flow data
   */
  async storeOptionsFlow(
    symbol: string,
    contract: OptionContract,
    executionType: 'sweep' | 'block' | 'regular',
    aggressor: 'buyer' | 'seller' | 'unknown',
    unusualScore: number
  ): Promise<string | null> {
    try {
      const flowData: Inserts<'options_flow'> = {
        symbol: symbol.toUpperCase(),
        strike: contract.strike,
        expiration_date: contract.expiration.split('T')[0], // Extract date part
        option_type: contract.type,
        volume: contract.volume,
        open_interest: contract.openInterest,
        premium: contract.last,
        total_premium: contract.premiumPaid,
        execution_type: executionType,
        aggressor: aggressor,
        unusual_score: unusualScore
      };
      
      const { data, error } = await supabaseAdmin
        .from('options_flow')
        .insert(flowData)
        .select('id')
        .single();
      
      if (error) {
        console.error('Error storing options flow:', error);
        return null;
      }
      
      return data.id;
    } catch (error) {
      console.error('Database error storing options flow:', error);
      return null;
    }
  }
  
  /**
   * Get unusual activity for a symbol with pagination
   */
  async getUnusualActivity(
    symbol?: string,
    minScore: number = 5,
    limit: number = 50,
    offset: number = 0
  ): Promise<Tables<'unusual_activity'>[]> {
    try {
      let query = supabaseAdmin
        .from('unusual_activity')
        .select('*')
        .gte('unusual_score', minScore)
        .order('detected_at', { ascending: false })
        .range(offset, offset + limit - 1);
      
      if (symbol) {
        query = query.eq('symbol', symbol.toUpperCase());
      }
      
      const { data, error } = await query;
      
      if (error) {
        console.error('Error fetching unusual activity:', error);
        return [];
      }
      
      return data || [];
    } catch (error) {
      console.error('Database error fetching unusual activity:', error);
      return [];
    }
  }
  
  /**
   * Get options flow for a symbol
   */
  async getOptionsFlow(
    symbol: string,
    hours: number = 24,
    limit: number = 100
  ): Promise<Tables<'options_flow'>[]> {
    try {
      const since = new Date();
      since.setHours(since.getHours() - hours);
      
      const { data, error } = await supabaseAdmin
        .from('options_flow')
        .select('*')
        .eq('symbol', symbol.toUpperCase())
        .gte('timestamp', since.toISOString())
        .order('timestamp', { ascending: false })
        .limit(limit);
      
      if (error) {
        console.error('Error fetching options flow:', error);
        return [];
      }
      
      return data || [];
    } catch (error) {
      console.error('Database error fetching options flow:', error);
      return [];
    }
  }
  
  /**
   * Update outcome tracking for unusual activity
   */
  async updateActivityOutcome(
    activityId: string,
    currentPrice: number,
    daysAfter: 1 | 3 | 7
  ): Promise<boolean> {
    try {
      const updateField = `price_${daysAfter}day`;
      const { error } = await supabaseAdmin
        .from('unusual_activity')
        .update({ [updateField]: currentPrice })
        .eq('id', activityId);
      
      if (error) {
        console.error('Error updating activity outcome:', error);
        return false;
      }
      
      // If this is the 7-day update, calculate the outcome
      if (daysAfter === 7) {
        await this.calculateOutcome(activityId);
      }
      
      return true;
    } catch (error) {
      console.error('Database error updating outcome:', error);
      return false;
    }
  }
  
  /**
   * Get user's watchlist
   */
  async getUserWatchlist(userId: string): Promise<string[]> {
    try {
      const { data, error } = await supabaseAdmin
        .from('watchlists')
        .select('symbols')
        .eq('user_id', userId)
        .single();
      
      if (error) {
        console.error('Error fetching watchlist:', error);
        return [];
      }
      
      return data?.symbols || [];
    } catch (error) {
      console.error('Database error fetching watchlist:', error);
      return [];
    }
  }
  
  /**
   * Update user's watchlist
   */
  async updateUserWatchlist(userId: string, symbols: string[]): Promise<boolean> {
    try {
      const { error } = await supabaseAdmin
        .from('watchlists')
        .update({ symbols: symbols.map(s => s.toUpperCase()) })
        .eq('user_id', userId);
      
      if (error) {
        console.error('Error updating watchlist:', error);
        return false;
      }
      
      return true;
    } catch (error) {
      console.error('Database error updating watchlist:', error);
      return false;
    }
  }
  
  /**
   * Track API usage for billing
   */
  async trackApiUsage(
    userId: string,
    endpoint: string,
    symbol?: string,
    responseTimeMs?: number,
    creditsUsed: number = 1
  ): Promise<void> {
    try {
      // Get user's subscription tier
      const { data: profile } = await supabaseAdmin
        .from('profiles')
        .select('subscription_tier')
        .eq('id', userId)
        .single();
      
      const usageData: Inserts<'api_usage'> = {
        user_id: userId,
        endpoint,
        symbol: symbol?.toUpperCase(),
        response_time_ms: responseTimeMs,
        credits_used: creditsUsed,
        subscription_tier: profile?.subscription_tier || 'free'
      };
      
      await supabaseAdmin
        .from('api_usage')
        .insert(usageData);
    } catch (error) {
      console.error('Error tracking API usage:', error);
      // Don't throw - this shouldn't break the main request
    }
  }
  
  /**
   * Check user's feature access
   */
  async checkFeatureAccess(
    userId: string,
    featureName: string
  ): Promise<{ hasAccess: boolean; usageCount: number; usageLimit: number | null }> {
    try {
      const { data, error } = await supabaseAdmin
        .from('feature_access')
        .select('access_granted, usage_count, usage_limit')
        .eq('user_id', userId)
        .eq('feature_name', featureName)
        .single();
      
      if (error || !data) {
        return { hasAccess: false, usageCount: 0, usageLimit: null };
      }
      
      const hasAccess = data.access_granted && 
        (data.usage_limit === null || data.usage_count < data.usage_limit);
      
      return {
        hasAccess,
        usageCount: data.usage_count || 0,
        usageLimit: data.usage_limit
      };
    } catch (error) {
      console.error('Error checking feature access:', error);
      return { hasAccess: false, usageCount: 0, usageLimit: null };
    }
  }
  
  /**
   * Increment feature usage
   */
  async incrementFeatureUsage(userId: string, featureName: string): Promise<void> {
    try {
      await supabaseAdmin.rpc('increment_feature_usage', {
        p_user_id: userId,
        p_feature_name: featureName
      });
    } catch (error) {
      console.error('Error incrementing feature usage:', error);
    }
  }
  
  /**
   * Get market-wide unusual activity statistics
   */
  async getMarketStatistics(hours: number = 24): Promise<any> {
    try {
      const since = new Date();
      since.setHours(since.getHours() - hours);
      
      const { data, error } = await supabaseAdmin
        .from('unusual_activity')
        .select('symbol, unusual_score, premium_paid, execution_type')
        .gte('detected_at', since.toISOString())
        .gte('unusual_score', 6);
      
      if (error) {
        console.error('Error fetching market statistics:', error);
        return null;
      }
      
      // Calculate statistics
      const stats = {
        totalUnusualActivity: data.length,
        totalPremium: data.reduce((sum, item) => sum + (item.premium_paid || 0), 0),
        sweepCount: data.filter(item => item.execution_type === 'sweep').length,
        blockCount: data.filter(item => item.execution_type === 'block').length,
        averageScore: data.reduce((sum, item) => sum + (item.unusual_score || 0), 0) / data.length,
        topSymbols: this.getTopSymbols(data),
        scoreDistribution: this.getScoreDistribution(data)
      };
      
      return stats;
    } catch (error) {
      console.error('Database error fetching market statistics:', error);
      return null;
    }
  }
  
  // Private helper methods
  
  private async upsertStock(symbol: string, currentPrice: number): Promise<void> {
    try {
      const { error } = await supabaseAdmin
        .from('stocks')
        .upsert({
          symbol: symbol.toUpperCase(),
          name: `${symbol.toUpperCase()} Corporation`, // Would be fetched from API
          current_price: currentPrice
        }, {
          onConflict: 'symbol'
        });
      
      if (error) {
        console.error('Error upserting stock:', error);
      }
    } catch (error) {
      console.error('Database error upserting stock:', error);
    }
  }
  
  private mapExecutionType(flags: string[]): 'sweep' | 'block' | 'regular' {
    if (flags.some(flag => flag.includes('sweep'))) return 'sweep';
    if (flags.some(flag => flag.includes('block') || flag.includes('Massive'))) return 'block';
    return 'regular';
  }
  
  private async calculateOutcome(activityId: string): Promise<void> {
    try {
      const { data, error } = await supabaseAdmin
        .from('unusual_activity')
        .select('price_at_detection, price_7day')
        .eq('id', activityId)
        .single();
      
      if (error || !data || !data.price_at_detection || !data.price_7day) {
        return;
      }
      
      const magnitude = ((data.price_7day - data.price_at_detection) / data.price_at_detection) * 100;
      const direction = magnitude > 2 ? 'up' : magnitude < -2 ? 'down' : 'neutral';
      
      await supabaseAdmin
        .from('unusual_activity')
        .update({
          outcome_direction: direction,
          outcome_magnitude: Math.abs(magnitude)
        })
        .eq('id', activityId);
    } catch (error) {
      console.error('Error calculating outcome:', error);
    }
  }
  
  private getTopSymbols(data: any[]): Array<{ symbol: string; count: number; totalPremium: number }> {
    const symbolStats = data.reduce((acc, item) => {
      if (!acc[item.symbol]) {
        acc[item.symbol] = { count: 0, totalPremium: 0 };
      }
      acc[item.symbol].count++;
      acc[item.symbol].totalPremium += item.premium_paid || 0;
      return acc;
    }, {} as Record<string, { count: number; totalPremium: number }>);
    
    return Object.entries(symbolStats)
      .map(([symbol, stats]) => ({ symbol, ...stats }))
      .sort((a, b) => b.totalPremium - a.totalPremium)
      .slice(0, 10);
  }
  
  private getScoreDistribution(data: any[]): Record<string, number> {
    const distribution = { '6-7': 0, '8-9': 0, '10': 0 };
    
    data.forEach(item => {
      const score = item.unusual_score || 0;
      if (score >= 6 && score <= 7) distribution['6-7']++;
      else if (score >= 8 && score <= 9) distribution['8-9']++;
      else if (score === 10) distribution['10']++;
    });
    
    return distribution;
  }
}

export const dbService = new DatabaseService();