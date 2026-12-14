/**
 * Undo / redo for annotation edits (pen strokes, eraser, highlights, notes).
 *
 * The stack stores *commands*, each knowing how to reverse and re-apply
 * itself, so it stays independent of how marks are persisted. A command is
 * pushed after its first application; `redo` re-applies it.
 */
export interface Command {
  /** Short human label, shown in the "Undone: …" toast. */
  label: string;
  undo(): void;
  redo(): void;
}

export class History {
  private past: Command[] = [];
  private future: Command[] = [];

  constructor(
    private readonly limit = 200,
    private readonly onChange: () => void = () => {},
  ) {}

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Record a command that has just been applied. Drops any redo branch. */
  push(command: Command): void {
    this.past.push(command);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.onChange();
  }

  /**
   * Reverse the latest command. If the command throws, it stays where it was
   * (so the stacks keep describing what is actually applied) and the error
   * is rethrown.
   */
  undo(): Command | null {
    const command = this.past.pop();
    if (!command) return null;
    try {
      command.undo();
    } catch (error) {
      this.past.push(command);
      throw error;
    }
    this.future.push(command);
    this.onChange();
    return command;
  }

  redo(): Command | null {
    const command = this.future.pop();
    if (!command) return null;
    try {
      command.redo();
    } catch (error) {
      this.future.push(command);
      throw error;
    }
    this.past.push(command);
    this.onChange();
    return command;
  }

  clear(): void {
    if (!this.past.length && !this.future.length) return;
    this.past = [];
    this.future = [];
    this.onChange();
  }
}