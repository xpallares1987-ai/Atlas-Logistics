/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

type Callback<T = unknown> = (data: T) => void;

class EventBus {
  private events: Map<string, Callback<never>[]> = new Map();

  /**
   * Subscribe to an event
   */
  public on<T = unknown>(event: string, callback: Callback<T>): () => void {
    if (!this.events.has(event)) {
      this.events.set(event, []);
    }
    this.events.get(event)!.push(callback as Callback<never>);

    // Return an unsubscribe function
    return () => this.off(event, callback);
  }

  /**
   * Unsubscribe from an event
   */
  public off<T = unknown>(event: string, callback: Callback<T>): void {
    if (!this.events.has(event)) return;
    const list = this.events.get(event)!;
    const index = list.indexOf(callback as Callback<never>);
    if (index > -1) {
      list.splice(index, 1);
    }
  }

  /**
   * Emit an event to all subscribers
   */
  public emit<T = unknown>(event: string, data?: T): void {
    if (!this.events.has(event)) return;

    // Create copy of callback list to avoid mutation issues during invocation
    const callbacks = [...this.events.get(event)!] as Callback<T | undefined>[];
    callbacks.forEach((callback) => {
      try {
        callback(data);
      } catch (err) {
        console.error(
          `[EventBus] Error in listener for event "${event}":`,
          err,
        );
      }
    });
  }
}

// Singleton instance to be shared across the ESM modules
export const eventBus = new EventBus();
