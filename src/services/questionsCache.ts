/**
 * In-memory cache for storing questions temporarily during the prompt refinement flow
 * Questions are automatically cleaned up after 15 minutes to prevent memory leaks
 */

interface CachedQuestions {
  questions: any[];
  timestamp: number;
  userId?: string;
  loadingAnswer?: string; // Answer to loading question (a, b, c, or d)
  category?: 'writing' | 'coding' | 'analytics' | 'creative' | 'research' | 'general';
}

class QuestionsCache {
  private cache: Map<string, CachedQuestions> = new Map();
  private readonly TTL_MS = 15 * 60 * 1000; // 15 minutes
  private cleanupInterval: NodeJS.Timeout;

  constructor() {
    // Run cleanup every 60 minutes
    this.cleanupInterval = setInterval(() => {
      this.cleanup();
    }, 60 * 60 * 1000);
  }

  /**
   * Store questions for a promptID
   */
  set(promptID: string, questions: any[], userId?: string, category?: 'writing' | 'coding' | 'analytics' | 'creative' | 'research' | 'general'): void {
    this.cache.set(promptID, {
      questions,
      timestamp: Date.now(),
      ...(userId && { userId }),
      ...(category && { category })
    });
  }

  /**
   * Retrieve questions for a promptID
   * Returns null if not found or expired
   */
  get(promptID: string): any[] | null {
    const cached = this.cache.get(promptID);
    
    if (!cached) {
      return null;
    }

    // Check if expired
    if (Date.now() - cached.timestamp > this.TTL_MS) {
      this.cache.delete(promptID);
      return null;
    }

    return cached.questions;
  }

  /**
   * Store loading question answer for a promptID
   */
  setLoadingAnswer(promptID: string, answer: string): void {
    const cached = this.cache.get(promptID);
    if (cached) {
      cached.loadingAnswer = answer;
    }
  }

  /**
   * Get loading question answer for a promptID
   */
  getLoadingAnswer(promptID: string): string | null {
    const cached = this.cache.get(promptID);
    return cached?.loadingAnswer || null;
  }

  /**
   * Get category for a promptID
   */
  getCategory(promptID: string): 'writing' | 'coding' | 'analytics' | 'creative' | 'research' | 'general' | null {
    const cached = this.cache.get(promptID);
    return cached?.category || null;
  }

  /**
   * Delete questions for a promptID
   */
  delete(promptID: string): void {
    this.cache.delete(promptID);
  }

  /**
   * Remove expired entries
   */
  private cleanup(): void {
    const now = Date.now();
    let deletedCount = 0;

    for (const [promptID, cached] of this.cache.entries()) {
      if (now - cached.timestamp > this.TTL_MS) {
        this.cache.delete(promptID);
        deletedCount++;
      }
    }

    if (deletedCount > 0) {
      console.log(`[QuestionsCache] Cleaned up ${deletedCount} expired entries`);
    }
  }

  /**
   * Get cache statistics
   */
  getStats() {
    return {
      totalEntries: this.cache.size,
      oldestEntry: this.getOldestEntryAge(),
    };
  }

  private getOldestEntryAge(): number | null {
    if (this.cache.size === 0) return null;
    
    let oldest = Date.now();
    for (const cached of this.cache.values()) {
      if (cached.timestamp < oldest) {
        oldest = cached.timestamp;
      }
    }
    
    return Date.now() - oldest;
  }

  /**
   * Clear all cached questions
   */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Stop the cleanup interval (for graceful shutdown)
   */
  destroy(): void {
    clearInterval(this.cleanupInterval);
    this.cache.clear();
  }
}

// Export singleton instance
export const questionsCache = new QuestionsCache();
