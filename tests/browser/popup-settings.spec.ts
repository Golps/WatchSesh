import { test, expect, type Page } from '@playwright/test';
import { fixtureOrigin, saveSettings, withExtension } from './extension';

// The popup and its settings, seeded with a stand-in sesh so no room opens.
// They check what people complained about: a focus ring on open, settings
// hidden behind nested disclosures, and dialogs closing from their own padding.
const now = Date.now();
const line = (id: string, from = 'm2') => ({
  kind: 'message',
  id,
  from,
  name: from === 'm1' ? 'Maya' : 'Alex',
  text: id,
  at: now,
});
const member = (id: string, name: string) => ({
  id,
  name,
  avatar: null,
  avatarColor: null,
  joinedAt: now,
  wait: null,
  dropped: false,
  call: null,
});
const sesh = (hostId: string) => ({
  link: 'live',
  membership: { code: 'ABC234DEFG', memberId: 'm1', token: 'stand-in' },
  // No real tab has this id, so closing a tab never ends the stand-in sesh.
  tabId: 2_000_000_000,
  notice: null,
  ended: null,
  rejoin: null,
  room: {
    rev: 1,
    code: 'ABC234DEFG',
    service: 'youtube',
    createdAt: now,
    control: 'everyone',
    hostId,
    members: [member('m1', 'Maya'), member('m2', 'Alex')],
    passwordProtected: false,
    timeline: {
      seq: 1,
      mediaId: 'stand-in',
      title: 'Sample video',
      pos: 0,
      at: now,
      rate: 0,
      hold: false,
      by: null,
    },
  },
});

async function openPopup(page: Page, id: string): Promise<void> {
  await page.goto(`chrome-extension://${id}/popup.html`);
  await expect(page.getByText('Invite code')).toBeVisible();
}

async function openChat(page: Page, id: string): Promise<void> {
  await page.goto(`chrome-extension://${id}/chat.html`);
  await placeChat(page);
}

// In these standalone frame fixtures, replay the placement sent by the content
// script on each document load, including a reload of an existing chat.
async function placeChat(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.postMessage(
      { source: 'watchsesh-page', controlled: true, docked: true, watchPage: true },
      '*',
    );
  });
}

test('the popup names the service until the room has a title', async () => {
  await withExtension(async (context, id) => {
    const untitled = sesh('m1');
    untitled.room.timeline.title = '';
    await saveSettings(context, id, { sesh: untitled });
    const page = await context.newPage();
    await openPopup(page, id);
    await expect(page.getByText('YouTube sesh', { exact: true })).toBeVisible();
  });
});

test('the popup opens with nothing lit and keeps host settings in one dialog', async () => {
  await withExtension(async (context, id) => {
    await saveSettings(context, id, { sesh: sesh('m1') });
    const page = await context.newPage();
    await openPopup(page, id);

    const fontLoaded = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].some((face) => face.family === 'Allo' && face.status === 'loaded');
    });
    expect(fontLoaded, 'The packaged popup must load the shared brand font').toBe(true);

    // Focus rests on the popup itself, so no control shows a ring.
    expect(await page.evaluate(() => document.activeElement?.classList.contains('popup'))).toBe(
      true,
    );
    // The service's own logo stands in the header.
    await expect(page.getByRole('img', { name: 'YouTube' })).toBeVisible();

    await page.getByRole('button', { name: 'Sesh settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Sesh settings' });
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('DIALOG');

    // The password is a switch on the first level, and its field opens right under it.
    const password = dialog.getByRole('switch', { name: /Password/ });
    await expect(password).toHaveAttribute('aria-checked', 'false');
    await password.click();
    await expect(password).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.getByLabel('Password', { exact: true })).toBeFocused();
    await password.click();
    await expect(dialog.getByLabel('Password', { exact: true })).toHaveCount(0);

    // A click on the dialog's padding keeps it open; one on the backdrop closes it.
    const box = (await dialog.boundingBox())!;
    await page.mouse.click(box.x + 6, box.y + box.height - 6);
    await expect(dialog).toBeVisible();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height + 40);
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sesh settings' })).toBeFocused();
  });
});

test('only the host sees sesh settings in the popup', async () => {
  await withExtension(async (context, id) => {
    await saveSettings(context, id, { sesh: sesh('m2') });
    const page = await context.newPage();
    await openPopup(page, id);
    await expect(page.getByRole('button', { name: 'Sesh settings' })).toHaveCount(0);
    // Older hosts don’t report their four-person limit.
    await expect(page.locator('#members')).toContainText('2 / 4 spots');
  });
});

test('the popup keeps rejoin refusals after the saved offer clears', async () => {
  await withExtension(async (context, id) => {
    const roomCode = 'ABC234DEFG';
    const empty = { ...sesh('m1'), link: 'off', membership: null, room: null, tabId: null };
    const offer = {
      why: 'closed',
      code: roomCode,
      service: 'youtube',
      title: 'Sample video',
      until: Date.now() + 60_000,
    };
    const page = await context.newPage();
    const invite = page.getByLabel('Invite link or code');
    const password = page.getByLabel('Sesh password', { exact: true });
    const rejoin = page.getByRole('button', { name: 'Rejoin the sesh' });
    const refuse = async (reason: string, edit?: string) => {
      await saveSettings(context, id, { sesh: { ...empty, rejoin: offer } });
      await page.goto(`chrome-extension://${id}/popup.html`);
      await expect(rejoin).toBeVisible();
      // The background rolls back the saved seat before reporting the error.
      // Deliver those two events independently, as the installed popup receives them.
      await page.evaluate((code) => {
        const api = (
          globalThis as unknown as {
            chrome: { runtime: { sendMessage(message: { type: string }): Promise<unknown> } };
          }
        ).chrome;
        api.runtime.sendMessage = async ({ type }) => {
          if (type !== 'popup:join') throw new Error('Unexpected popup request');
          await new Promise<void>((done) => {
            window.addEventListener('fixture:refuse', () => done(), { once: true });
          });
          return { err: { code, message: code } };
        };
      }, reason);
      if (reason === 'J01') await page.getByRole('button', { name: 'Join', exact: true }).click();
      await rejoin.click();
      await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeDisabled();
      await saveSettings(context, id, { sesh: empty });
      await expect(rejoin).toHaveCount(0);
      if (edit) await invite.fill(edit);
      await page.evaluate(() => window.dispatchEvent(new Event('fixture:refuse')));
      if (!edit)
        await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeEnabled();
    };

    await refuse('J15');
    await expect(invite).toHaveValue(roomCode);
    await expect(password).toBeFocused();
    await expect(password).toHaveValue('');
    await password.fill('incorrect');
    await password.press('Enter');
    await page.evaluate(() => window.dispatchEvent(new Event('fixture:refuse')));
    await expect(password).toBeFocused();
    await expect(password).toHaveValue('');

    for (const [code, message] of [
      ['J01', "We couldn't find that sesh."],
      ['J08', 'This sesh has ended.'],
    ] as const) {
      await refuse(code);
      await expect(page.getByRole('alert')).toContainText(
        message + ' Ask the host for a fresh invite.',
      );
      await expect(invite).toBeFocused();
      await expect(password).toHaveCount(0);
    }

    const other = 'https://other.test/join#room=ABD234DEFG';
    await refuse('J15', other);
    await expect(invite).toHaveValue(other);
    await expect(page.getByRole('button', { name: 'Connect to this host' })).toBeVisible();
    await expect(password).toHaveCount(0);
    await expect(page.locator('#join-problem')).toBeEmpty();
  });
});

test('minimized chat counts new peer messages across reconnects without replaying history', async () => {
  await withExtension(async (context, id) => {
    const first = sesh('m1');
    const log = { code: first.membership.code, entries: [line('saved')] };
    await saveSettings(context, id, { 'watchsesh-chat-open': false, 'watchsesh-chat': log });
    const page = await context.newPage();
    await page.goto(`chrome-extension://${id}/chat.html`);
    // Observe the same badge updates the player receives from the frame.
    await page.evaluate(() => {
      window.addEventListener('message', ({ data }) => {
        if (data?.source !== 'watchsesh-chat') return;
        document.documentElement.dataset['badge'] = String(data.layout.unread ?? data.layout.kind);
      });
    });
    const badge = (value: string) =>
      expect(page.locator('html')).toHaveAttribute('data-badge', value);
    await placeChat(page);
    // Let the saved log load before the tab receives its membership.
    await badge('start');
    await saveSettings(context, id, { sesh: first });
    await badge('0');
    log.entries.push(line('mine', 'm1'), line('incoming'));
    const joined = { kind: 'activity', id: 'joined', text: 'Sam joined', at: now + 2 };
    const history = () => ({ ...log, entries: [...log.entries, joined] });
    await saveSettings(context, id, { 'watchsesh-chat': history() });
    await badge('1');

    await saveSettings(context, id, { sesh: { ...first, link: 'reconnecting' } });
    // The server's missed message sorts before the locally recorded activity.
    log.entries.push({ ...line('missed'), at: now + 1 });
    await saveSettings(context, id, { sesh: first, 'watchsesh-chat': history() });
    await badge('2');

    // A different room can arrive while the old log is still in storage.
    const second = sesh('m1');
    second.membership.code = second.room.code = 'ABC234DEFH';
    await saveSettings(context, id, { sesh: second });
    await badge('0');
    const next = { code: second.membership.code, entries: [line('earlier')] };
    await saveSettings(context, id, { 'watchsesh-chat': next });
    next.entries.push(line('new'));
    await saveSettings(context, id, { 'watchsesh-chat': next });
    await badge('1');
  });
});

test('legacy call metadata and a saved call cannot interrupt a chat draft or reopen devices', async () => {
  await withExtension(async (context, id) => {
    const initial = sesh('m1');
    const key = 'host:' + encodeURIComponent(fixtureOrigin()) + ':watchsesh-call-intent';
    const pairing = 'watchsesh-paired-instance';
    const page = await context.newPage();
    await saveSettings(context, id, { sesh: initial });
    await openChat(page, id);
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill('Still here');
    const call = {
      audio: { sessionId: 'legacy', trackName: 'voice' },
      video: { sessionId: 'legacy', trackName: 'camera' },
      muted: false,
    };
    const members = initial.room.members.map((person) => ({ ...person, call }));
    await saveSettings(context, id, {
      [key]: { code: initial.membership.code, memberId: 'm1' },
      [pairing]: { origin: fixtureOrigin(), calls: false },
      sesh: { ...initial, room: { ...initial.room, rev: 2, members } },
    });
    await saveSettings(context, id, { [pairing]: { origin: fixtureOrigin(), calls: true } });
    await expect(composer).toHaveValue('Still here');
    const expectTextOnly = async () => {
      await expect(composer).toBeVisible();
      await expect(
        page.locator('iframe, video, audio, .call-region, .incoming-call, .join-actions'),
      ).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText(
        /join voice|join video|is calling|in a call/i,
      );
    };
    await expectTextOnly();
    await page.reload();
    await placeChat(page);
    await expectTextOnly();
    for (const surface of ['sidebar', 'popup']) {
      if (surface === 'popup') await openPopup(page, id);
      const view = page.getByRole('button', { name: /View Alex/ });
      await view.click();
      const profile = page.getByRole('dialog', { name: /Alex/ });
      await expect(profile).toContainText('Watching with you');
      await expect(profile.getByRole('slider')).toHaveCount(0);
      await expect(profile).not.toContainText(/microphone|camera|voice|call/i);
      await profile.getByRole('button', { name: 'Remove from sesh' }).click();
      await expect(profile).toContainText('Remove Alex from this sesh?');
      await profile.getByRole('button', { name: 'Keep in sesh' }).click();
      await profile.getByRole('button', { name: 'Close' }).click();
      await expect(profile).toHaveCount(0);
      await expect(view).toBeFocused();
    }
  });
});

test('a full room keeps chat usable and every profile reachable', async () => {
  await withExtension(async (context, id) => {
    const fixture = sesh('m1');
    const members = Array.from({ length: 10 }, (_, i) => ({
      ...member(`m${i + 1}`, `Viewer ${i + 1} with a long name`),
      dropped: i === 4,
      call: i === 9 ? { muted: true, audio: null, video: null } : null,
    }));
    const room = { ...fixture.room, members, playerLimit: 10 };
    const unbroken = 'W'.repeat(64);
    const entries = [
      { kind: 'activity', id: 'joined', text: `${unbroken} joined`, at: now },
      { kind: 'message', id: 'hello', from: 'm3', name: unbroken, text: 'Hello', at: now },
    ];
    await saveSettings(context, id, {
      sesh: { ...fixture, room },
      'watchsesh-chat': { code: 'ABC234DEFG', entries },
    });
    const page = await context.newPage();
    await openPopup(page, id);
    await expect(page.locator('#members')).toContainText('9 watching');
    await expect(page.locator('#members')).toContainText('10 / 10 spots');
    await expect(page.getByText(/All 10 spots are taken/)).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(10);
    await expect(page.getByRole('button', { name: /Open chat/ })).toBeInViewport();
    const fits = await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(fits).toBe(true);

    // Drive the packaged chat with a watch page's presentation flags, without a live room.
    await page.setViewportSize({ width: 270, height: 420 });
    await openChat(page, id);
    // The longest name wraps, so nothing runs off the panel.
    const messages = page.locator('.messages');
    await expect(messages.getByText('Hello', { exact: true })).toBeVisible();
    await expect(messages.locator('time')).toBeInViewport({ ratio: 1 });
    expect(await messages.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    const input = page.getByRole('textbox', { name: 'Message' });
    await input.fill('Keep my draft');
    const everyone = page.getByRole('button', { name: /Show everyone in this sesh/ });
    await expect(everyone).toHaveText('+9');
    await everyone.click();
    const people = page.getByRole('dialog', { name: 'People in this sesh' });
    await expect(people.getByRole('listitem')).toHaveCount(10);
    await expect(people.getByText('Away · spot held')).toBeVisible();
    const last = people.getByRole('button', { name: /Viewer 10/ });
    await expect(last).toContainText('Watching');
    await expect(people.locator('.call')).toHaveCount(0);
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    const close = people.getByRole('button', { name: 'Close' });
    await expect(close).toBeInViewport();
    await close.click();
    await expect(people).toHaveCount(0);
    await expect(everyone).toBeFocused();
    // A profile opened from the list leads back to the same place.
    await everyone.click();
    await last.click();
    const profile = page.getByRole('dialog', { name: /Viewer 10/ });
    await profile.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(everyone).toBeFocused();
    await expect(input).toHaveValue('Keep my draft');
    await expect(input).toBeInViewport();
  });
});

test('session theme and profile actions stay accessible in a narrow, short chat', async () => {
  await withExtension(async (context, id) => {
    await saveSettings(context, id, { sesh: sesh('m1'), theme: 'dark' });
    const page = await context.newPage();
    await page.setViewportSize({ width: 270, height: 380 });
    await openChat(page, id);
    const settings = page.getByRole('button', { name: 'Session settings' });
    await settings.click();
    const tray = page.getByRole('dialog', { name: 'Session settings' });
    const light = tray.getByRole('radio', { name: 'Light' });
    const dark = tray.getByRole('radio', { name: 'Dark' });
    await expect(dark).toBeChecked();
    await dark.press('ArrowLeft');
    await expect(light).toBeChecked();
    await expect(light).toBeFocused();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await dark.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await tray.getByRole('button', { name: 'Leave sesh' }).scrollIntoViewIfNeeded();
    await expect(tray.getByRole('button', { name: 'Close' })).toBeInViewport();
    expect(await tray.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await tray.press('Escape');
    await expect(settings).toBeFocused();

    const edit = page.getByRole('button', { name: 'Edit your profile' });
    await edit.click();
    const profile = page.getByRole('dialog', { name: 'Your profile' });
    await expect(profile.getByLabel('Display name')).toBeFocused();
    const cancel = profile.getByRole('button', { name: 'Cancel' });
    const save = profile.getByRole('button', { name: 'Save' });
    await expect(cancel).toBeInViewport();
    await expect(save).toBeInViewport();
    await profile.getByRole('button', { name: 'Star', exact: true }).click();
    const colors = profile.getByRole('button', { name: 'Choose color' });
    await colors.click();
    const hex = profile.getByLabel('Hex color');
    await hex.fill('#bad');
    await expect(save).toBeDisabled();
    await colors.click();
    await expect(save).toBeEnabled();
    await expect(hex).toHaveCount(0);

    for (const width of [270, 360]) {
      await page.setViewportSize({ width, height: 380 });
      await expect(cancel).toBeInViewport();
      await expect(save).toBeInViewport();
      const fits = await profile.locator('.profile-fields').evaluate((el) => {
        return el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight;
      });
      expect(fits).toBe(true);
      const bounds = (await profile.boundingBox())!;
      const left = (await cancel.boundingBox())!;
      const right = (await save.boundingBox())!;
      expect(left.width).toBeCloseTo(right.width, 0);
      expect(left.x - bounds.x).toBeCloseTo(bounds.x + bounds.width - right.x - right.width, 0);
    }
    await cancel.click();
    await expect(edit).toBeFocused();
    await edit.click();
    await profile.press('Escape');
    await expect(edit).toBeFocused();
  });
});

test('reconnecting keeps unsaved edits local and never removes a password', async () => {
  await withExtension(async (context, id) => {
    const host = sesh('m1');
    host.room.passwordProtected = true;
    const link = (state: 'live' | 'reconnecting') =>
      saveSettings(context, id, { sesh: { ...host, link: state } });
    await link('live');
    const page = await context.newPage();
    await page.setViewportSize({ width: 260, height: 340 });
    await openChat(page, id);
    await page.getByRole('button', { name: 'Session settings' }).click();
    const tray = page.getByRole('dialog', { name: 'Session settings' });
    const change = tray.getByRole('button', { name: 'Change password' });
    await change.click();
    const password = tray.getByLabel('New password', { exact: true });
    const submit = tray.getByRole('button', { name: 'Save' });
    await password.fill('test-draft');
    await expect(submit).toBeEnabled();
    await link('reconnecting');
    await expect(password).toBeDisabled();
    await expect(submit).toBeDisabled();
    await link('live');
    await expect(password).toHaveValue('test-draft');
    await expect(submit).toBeEnabled();
    await tray.getByRole('button', { name: 'Cancel change' }).click();
    await expect(password).toHaveCount(0);
    await expect(change).toBeFocused();
    await expect(tray.getByRole('switch', { name: /Password/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await change.click();
    await expect(password).toHaveValue('');
    await tray.press('Escape');

    const edit = page.getByRole('button', { name: 'Edit your profile' });
    await edit.click();
    const profile = page.getByRole('dialog', { name: 'Your profile' });
    const name = profile.getByLabel('Display name');
    await name.fill('Still here');
    await link('reconnecting');
    const save = profile.getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();
    await expect(profile.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    await link('live');
    await expect(save).toBeEnabled();
    await expect(name).toHaveValue('Still here');
    await profile.press('Escape');
    await expect(edit).toBeFocused();
  });
});
