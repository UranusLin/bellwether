/**
 * Output for work that runs in parallel but should read in order. Each
 * section collects its lines; sections are printed in the order they were
 * created, and a section's lines appear as soon as every earlier section has
 * finished.
 */
import type { Row } from './report.js';

export type Print = (line: string) => void;

export class Section {
  readonly lines: string[] = [];
  /** Transactions sent in this section, for the summary table. */
  readonly rows: Row[] = [];
  finished = false;

  constructor(
    private readonly log: OrderedLog,
    readonly title: string,
  ) {}

  print(line: string): void {
    this.lines.push(line);
    this.log.flush();
  }

  finish(): void {
    this.finished = true;
    this.log.flush();
  }
}

export class OrderedLog {
  private readonly sections: Section[] = [];
  private current = 0;
  private printedLines = 0;
  private titlePrinted = false;

  constructor(private readonly out: Print) {}

  section(title: string): Section {
    const s = new Section(this, title);
    this.sections.push(s);
    return s;
  }

  flush(): void {
    while (this.current < this.sections.length) {
      const s = this.sections[this.current]!;
      if (!this.titlePrinted) {
        this.titlePrinted = true;
        if (s.title !== '') {
          if (this.current > 0) this.out('');
          this.out(s.title);
        }
      }
      while (this.printedLines < s.lines.length) this.out(s.lines[this.printedLines++]!);
      if (!s.finished) return;
      this.current++;
      this.printedLines = 0;
      this.titlePrinted = false;
    }
  }

  /** Prints whatever is left, including unfinished sections, for example after a failure. */
  drain(): void {
    while (this.current < this.sections.length) {
      this.sections[this.current]!.finished = true;
      this.flush();
    }
  }

  get rows(): Row[] {
    return this.sections.flatMap((s) => s.rows);
  }
}
