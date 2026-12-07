import { describe, it, expect, beforeEach } from 'vitest';
import { useStore } from '../../core/store';
import { useDialogs } from '../dialogs';
import { confirmDiscard } from '../actions';

const S = () => useStore.getState();
beforeEach(() => { S().newProject('t'); useDialogs.setState({ confirm: null }); });

describe('confirmDiscard', () => {
  it('does not ask for a pristine/empty or clean project', async () => {
    expect(await confirmDiscard()).toBe(true);
    S().addWall({ start: { x: 0, y: 0 }, end: { x: 3, y: 0 } });
    S().markSaved();
    expect(await confirmDiscard()).toBe(true);
    expect(useDialogs.getState().confirm).toBeNull();
  });
  it('asks in-app when dirty; resolves on confirm / cancel', async () => {
    S().addWall({ start: { x: 0, y: 0 }, end: { x: 3, y: 0 } });
    const p = confirmDiscard();
    expect(useDialogs.getState().confirm).not.toBeNull();
    useDialogs.getState().confirm!.resolve(true);
    expect(await p).toBe(true);
    expect(useDialogs.getState().confirm).toBeNull();
    const q = confirmDiscard();
    useDialogs.getState().confirm!.resolve(false);
    expect(await q).toBe(false);
  });
});
