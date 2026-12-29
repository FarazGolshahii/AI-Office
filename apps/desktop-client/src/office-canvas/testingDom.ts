// What jsdom lacks and the tests of the floor’s components need. Test-only: nothing in the app
// imports it.

/** jsdom has no layout and no `ResizeObserver`. This one reports when the test says so. */
export class FakeResizeObserver implements ResizeObserver {
  private static readonly all = new Set<FakeResizeObserver>();
  private readonly targets = new Set<Element>();

  constructor(private readonly react: () => void) {
    FakeResizeObserver.all.add(this);
  }

  /** Something has another size. */
  static report(): void {
    for (const observer of this.all) if (observer.targets.size) observer.react();
  }

  /** How many elements are being watched. */
  static watched(): number {
    return [...this.all].reduce((n, observer) => n + observer.targets.size, 0);
  }

  observe(target: Element): void {
    this.targets.add(target);
  }

  unobserve(target: Element): void {
    this.targets.delete(target);
  }

  disconnect(): void {
    this.targets.clear();
  }
}
