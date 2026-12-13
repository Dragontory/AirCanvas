import { describe, expect, it, vi } from 'vitest';
import { linePoints, makeStroke } from '../test/fixtures';
import { DrawingDocument, type DocumentChange } from './document';

describe('DrawingDocument', () => {
  it('appends strokes in paint order and tracks point totals', () => {
    const document = new DrawingDocument();
    const first = makeStroke({ points: linePoints(3) });
    const second = makeStroke({ points: linePoints(5) });
    document.insertStroke(first);
    document.insertStroke(second);
    expect(document.strokes).toEqual([first, second]);
    expect(document.strokeCount).toBe(2);
    expect(document.pointCount).toBe(8);
    expect(document.getStroke(second.id)).toBe(second);
  });

  it('inserts at an explicit index', () => {
    const document = new DrawingDocument();
    const [a, b, c] = [makeStroke(), makeStroke(), makeStroke()];
    document.insertStroke(a);
    document.insertStroke(c);
    document.insertStroke(b, 1);
    expect(document.strokes).toEqual([a, b, c]);
  });

  it('rejects duplicate ids and out-of-range indices', () => {
    const document = new DrawingDocument();
    const stroke = makeStroke();
    document.insertStroke(stroke);
    expect(() => {
      document.insertStroke(stroke);
    }).toThrow(/already/);
    expect(() => {
      document.insertStroke(makeStroke(), 5);
    }).toThrow(RangeError);
  });

  it('removes a stroke and reports its former index', () => {
    const document = new DrawingDocument();
    const [a, b, c] = [makeStroke(), makeStroke(), makeStroke()];
    for (const stroke of [a, b, c]) {
      document.insertStroke(stroke);
    }
    expect(document.removeStroke(b.id)).toEqual({ stroke: b, index: 1 });
    expect(document.strokes).toEqual([a, c]);
    expect(document.pointCount).toBe(a.points.length + c.points.length);
    expect(() => document.removeStroke(b.id)).toThrow(/not in the document/);
  });

  it('replaces all strokes in one notification', () => {
    const document = new DrawingDocument();
    document.insertStroke(makeStroke());
    const listener = vi.fn<(change: DocumentChange) => void>();
    document.subscribe(listener);
    const replacement = [makeStroke(), makeStroke()];
    document.replaceAll(replacement);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]?.[0].kind).toBe('replace-all');
    expect(document.strokes).toEqual(replacement);
    expect(document.pointCount).toBe(8);
  });

  it('reports insert and remove changes with indices', () => {
    const document = new DrawingDocument();
    const changes: DocumentChange[] = [];
    const unsubscribe = document.subscribe((change) => changes.push(change));
    const stroke = makeStroke();
    document.insertStroke(stroke);
    document.removeStroke(stroke.id);
    unsubscribe();
    document.insertStroke(makeStroke());
    expect(changes).toEqual([
      { kind: 'insert', stroke, index: 0 },
      { kind: 'remove', stroke, index: 0 },
    ]);
  });
});
