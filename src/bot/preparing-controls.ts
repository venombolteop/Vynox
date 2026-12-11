type Preparing = { run: string; requestedBy: number };
type Reply = readonly [title: string, text: string];
type Control = 'pause' | 'resume' | 'skip' | 'stop';

export async function preparingControl(
  op: Control, preparing: Preparing | undefined, lookingUp: boolean,
  maySkip: (requester: number) => Promise<boolean>, skip: (run: string) => boolean | Promise<boolean>,
): Promise<Reply | undefined> {
  if ((!preparing && !lookingUp) || op === 'stop') return;
  if (op === 'pause' || op === 'resume') return ['Starting playback', 'The track is still starting. Try again once it is playing.'];
  if (!preparing) return ['Starting playback', 'The source is still being checked. Use /end to cancel it.'];
  if (!await maySkip(preparing.requestedBy)) return ['Playback controls', 'Only an admin or the requester can skip this track.'];
  return await skip(preparing.run)
    ? ['Skip accepted', 'The pending track was cancelled. The player will try the next queued track, if there is one.']
    : ['Playback changed', 'This attempt ended already. Send /skip again for the current player.'];
}
