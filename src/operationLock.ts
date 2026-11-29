export class OperationLock {
  private current?: string;

  tryAcquire(operation: string): boolean {
    if (this.current) {
      return false;
    }

    this.current = operation;
    return true;
  }

  release(): void {
    this.current = undefined;
  }

  get active(): string | undefined {
    return this.current;
  }
}
