import { expect, test } from '@playwright/test';
import { APP, addPeople, atHome, emailedCode, expectRoomBetween, hostMeetup, joinAs, linkOn, press, reply, signIn, tap, totp, typeCode, voteFor } from './helpers';

test('fixed date: from a new meetup to "it is on", with a typed start and no coordinates shown to anyone', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await signIn(page, 'host-fixed@example.com');
  const link = await hostMeetup(page, ['Mia', 'Sam', 'Lee']);

  // Mia shares GPS. Sam types a place instead. Lee can't go.
  const mia = await joinAs(browser, link, 'Mia');
  await expect(mia.page.getByRole('button', { name: 'Pick your name' })).toHaveCount(0);
  await expectRoomBetween(mia.page, "the guest's first screen");
  await mia.page.getByRole('radio', { name: 'Going' }).click();
  await expect(mia.page.getByRole('button', { name: 'Add your start' })).toBeDisabled(); // it says what's missing
  await reply(mia.page, 'Going');
  await expectRoomBetween(mia.page, "the guest's food vote");
  await voteFor(mia.page, 'Pizza', 'Tacos');

  const sam = await joinAs(browser, link, 'Sam');
  await sam.page.getByRole('radio', { name: 'Maybe' }).click();
  await press(sam.page, 'Type a place');
  await sam.page.getByLabel('Station, street or postcode').fill('Bugis MRT');
  await press(sam.page, 'Search');
  await expect(sam.page.getByText('Results from OpenStreetMap.')).toBeVisible(); // OneMap is down in the demo, so the next service answered
  await tap(sam.page, 'Bugis MRT Road'); // picking a match saves it
  await expect(sam.page.getByText('From Bugis MRT Road')).toBeVisible();
  await press(sam.page, 'Continue');
  await voteFor(sam.page, 'Pizza');

  const lee = await joinAs(browser, link, 'Lee');
  await lee.page.getByRole('radio', { name: "Can't go" }).click();
  await expect(lee.page.getByText('Your start')).toHaveCount(0); // nothing more to ask of someone who isn't coming
  await press(lee.page, 'Send');
  await expect(lee.page.getByRole('heading', { name: 'Maybe next time' })).toBeVisible();

  // The host sees everyone's state, then finds the middle. Pizza has the most votes.
  await page.reload();
  await expect(page.getByRole('heading', { name: "Everyone's in" })).toBeVisible();
  await expect(page.getByText('Pizza has the most votes.')).toBeVisible();
  await expect(page.getByText('2 going, 1 maybe, 0 no reply')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Pizza, 3 votes' })).toBeVisible();
  // The host's own start comes first; Find places waits for it.
  await expect(page.getByText('Add it to find places')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find places' })).toBeDisabled();
  await press(page, 'Use my location');
  await expect(page.getByText('From your location')).toBeVisible();
  await expectRoomBetween(page, "the host's voting screen");
  await press(page, 'Find places');
  await expect(page.getByRole('heading', { name: 'Pick places' })).toBeVisible();
  await expect(page.getByText('Places: OpenStreetMap. Trip times: estimated from distance.')).toBeVisible();
  await expect(page.locator('button.r[aria-pressed]')).toHaveCount(8);

  // Found places by mistake: Back reopens the food vote with the votes kept, then find them again.
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('button', { name: 'Find places' })).toBeEnabled();
  await press(page, 'Find places');
  await expect(page.getByRole('heading', { name: 'Pick places' })).toBeVisible();

  // Two places means a final vote; the host votes first.
  await tap(page, 'Star Table');
  await tap(page, 'Fair Middle');
  await press(page, 'Start the vote');
  await tap(page, 'Star Table');
  await press(page, 'Vote and share');
  await expect(page.getByText('1 of 3 voted.')).toBeVisible(); // Lee can't go, so three people count

  await mia.page.reload();
  await tap(mia.page, 'Fair Middle');
  await press(mia.page, 'Vote');
  await expect(mia.page.getByText('Your place vote')).toBeVisible();
  await sam.page.reload();
  await tap(sam.page, 'Fair Middle');
  await press(sam.page, 'Vote'); // a maybe who votes becomes going
  await expect(sam.page.getByText('Your place vote')).toBeVisible();

  await page.reload();
  await tap(page, 'Lock in Fair Middle');
  await expect(page.getByText('Midnight poetry party is on')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Fair Middle' })).toBeVisible();
  await expect(page.getByText('3 going').first()).toBeVisible();

  // Share the plan: the trip's details as text, with a picture of the plan.
  await page.evaluate(() => {
    const w = window as any;
    w.__shared = null;
    (navigator as any).canShare = () => true;
    (navigator as any).share = async (d: any) => { w.__shared = { text: d.text, files: (d.files ?? []).map((f: File) => ({ type: f.type, size: f.size })) }; };
  });
  await press(page, 'Share the plan');
  await expect.poll(() => page.evaluate(() => (window as any).__shared)).not.toBeNull();
  const shared = await page.evaluate(() => (window as any).__shared);
  expect(shared.text).toMatch(/is on\nWhen: .+\nWhere: Fair Middle/);
  expect(shared.text).toContain('Plan: http');
  expect(shared.text).not.toMatch(/invited you/);
  expect(shared.files[0].type).toBe('image/png');
  expect(shared.files[0].size).toBeGreaterThan(20_000);

  await mia.page.reload();
  await expect(mia.page.getByRole('heading', { name: 'Fair Middle' })).toBeVisible();
  await expect(mia.page.getByRole('link', { name: 'Directions' })).toBeVisible();

  // After confirmation: only the reply can change. Food and place are final.
  await expect(mia.page.getByRole('button', { name: 'Change', exact: true })).toHaveCount(1);
  await press(mia.page, 'Change');
  if (await mia.page.getByText('Enter your code').isVisible()) await typeCode(mia.page, mia.code);
  await expect(mia.page.getByRole('heading', { name: 'Change your reply' })).toBeVisible();
  await expect(mia.page.getByText('The plan is set. Only your reply can change.')).toBeVisible();
  await expect(mia.page.getByRole('heading', { name: 'Your choices' })).toHaveCount(0);
  await mia.page.getByRole('radio', { name: 'Maybe' }).click();
  await press(mia.page, 'Save');
  await expect(mia.page.getByText('Midnight poetry party is on')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Maybe').first()).toBeVisible();

  // Privacy: what a guest's browser receives never holds another person's position.
  const seen = await (await mia.page.request.get(`${APP}/api/g/${link.split('/j/')[1]}`)).json();
  const others = JSON.stringify(seen.meetup.people);
  expect(others).not.toMatch(/"lat"|"lng"/);
  // The crew map: others are unnamed rough areas unless they chose to share; only Mia's own pin is exact.
  const map = (await (await mia.page.request.get(`${APP}/api/g/${link.split('/j/')[1]}/map`)).json()).map;
  expect(map.people.filter((p: { kind: string }) => p.kind === 'you')).toHaveLength(1);
  expect(map.people.filter((p: { kind: string }) => p.kind !== 'you').every((p: { kind: string; name: string | null }) => p.kind === 'rough' && p.name === null)).toBe(true);
});

test('delete: the host deletes a meetup from Home and the guest link stops working', async ({ page, browser }) => {
  await signIn(page, 'host-delete@example.com');
  const link = await hostMeetup(page, ['Mia']);
  const mia = await joinAs(browser, link, 'Mia');
  await page.goto(`${APP}/`);
  await expect(page.getByRole('heading', { name: 'Midnight poetry party' })).toBeVisible();
  await page.getByRole('link', { name: /Delete Midnight poetry party/ }).click();
  await expect(page.getByText(/deletes the meetup for everyone/i)).toBeVisible();
  await expectRoomBetween(page, 'main');
  await press(page, 'Delete for everyone');
  await expect(page.getByText('No meetups yet.')).toBeVisible();
  await mia.page.reload();
  await expect(page.getByText('Midnight poetry party')).toHaveCount(0);
  await expect(mia.page.getByText(/link doesn't work|Link not active/i).first()).toBeVisible();
});

test('guest code: a new browser needs only the code, and three wrong tries pause it', async ({ page, browser }) => {
  await signIn(page, 'host-code@example.com');
  const link = await hostMeetup(page, ['Mia']);
  const mia = await joinAs(browser, link, 'Mia');
  expect(mia.code).toMatch(/^[2-9A-HJ-NP-Z]{4}$/);

  const fresh = async () => (await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })).newPage();
  const other = await fresh();
  await other.goto(link);
  await press(other, 'I have a code');
  await expectRoomBetween(other, 'the code screen');
  await typeCode(other, mia.code.toLowerCase()); // small letters are fine, and the last one sends it
  await expect(other.getByRole('heading', { name: 'Can you make it, Mia?' })).toBeVisible();

  const stranger = await fresh();
  await stranger.goto(link);
  await press(stranger, 'I have a code');
  for (const wrong of ['ZZZ9', 'ZZZ8', 'ZZZ7']) {
    await typeCode(stranger, wrong);
    await expect(stranger.getByRole('alert')).toHaveText(wrong === 'ZZZ7' ? /Too many wrong tries/ : 'Wrong code.');
    await expect(stranger.locator('.codes input')).toHaveValue(''); // emptied for the next try
  }
  await expect(stranger.getByText('Too many wrong tries. Try again in 10 minutes.')).toBeVisible();
  await expect(stranger.locator('.codes input')).not.toBeEditable();
});

test('date and time picker: a day, a time slot and a nudge; copying the link; editing the way to get there', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page, 'host-picker@example.com');
  await tap(page, 'New meetup');
  await page.getByLabel('Name', { exact: true }).fill('Picker check');
  await page.locator('.pill[aria-pressed=true]').first().click(); // the date it starts with
  await expectRoomBetween(page, 'the calendar');
  const day = new Date(Date.now() + 3 * 864e5);
  const [full, short, date, month] = [day.toLocaleDateString('en-GB', { weekday: 'long' }), day.toLocaleDateString('en-GB', { weekday: 'short' }), day.getDate(), day.toLocaleDateString('en-GB', { month: 'long' })];
  await page.getByRole('button', { name: `${full} ${date} ${month}`, exact: true }).click(); // moves on to the time on a phone
  await expect(page.getByRole('tab', { name: `${short} ${date} ${month.slice(0, 3)}` })).toBeVisible();
  await page.getByRole('radio', { name: 'Evening' }).click();
  await page.getByRole('button', { name: '7:00 PM', exact: true }).click();
  await page.getByRole('button', { name: '15 minutes later' }).click();
  await expect(page.getByRole('tab', { name: '7:15 PM' })).toBeVisible();
  await expectRoomBetween(page, 'the time picker');
  await press(page, 'Set');
  await expect(page.getByRole('button', { name: `${short} ${date} ${month.slice(0, 3)}, 7:15 PM` })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Picker check'); // nothing typed was lost
  await expect(page.getByRole('button', { name: /^Car\s*Pro$/ })).toBeVisible(); // Car comes with Pro
  await expect(page.getByRole('button', { name: /Guests pick their own.*Pro/ })).toBeVisible(); // so does letting guests pick
  await expectRoomBetween(page, 'the new meetup screen');
  await press(page, 'Create');
  await tap(page, 'Pizza');
  await tap(page, 'Ramen');
  await press(page, 'Vote');
  await expect(page.getByRole('heading', { name: 'Share the link' })).toBeVisible();
  await expect(page.getByText('Picker check')).toBeVisible();
  await expectRoomBetween(page, 'the share screen');
  await press(page, 'Copy');
  await expect(page.getByText('Link copied')).toBeVisible(); // copying sends the link out, like Share
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/j\/[A-Za-z0-9_-]+$/);
  // Editing is open before the plan is set; the way to get there is offered there.
  await page.getByRole('link', { name: 'Edit meetup' }).click();
  await expect(page.getByText('Getting there')).toBeVisible();
  await expect(page.getByRole('button', { name: /7:15 PM/ })).toBeVisible();
  await expectRoomBetween(page, 'the edit screen');
});

test('date vote: guests tick dates, the host sets one, and whoever picked it starts as going', async ({ page, browser }) => {
  await signIn(page, 'host-dates@example.com');
  await tap(page, 'New meetup');
  await page.getByLabel('Name', { exact: true }).fill('Midnight poetry party');
  await press(page, 'Vote on dates');
  await expect(page.getByRole('button', { name: 'Pick at least 2' })).toBeDisabled();
  await page.getByRole('button', { name: 'Friday 15 January', exact: true }).click();
  await page.getByRole('button', { name: 'Saturday 16 January', exact: true }).click();
  await expect(page.getByText('2 of 5')).toBeVisible();
  await page.getByRole('button', { name: /^Change the time for Sat 16 Jan/ }).click();
  await page.getByRole('radio', { name: 'Afternoon' }).click();
  await page.getByRole('button', { name: '1:00 PM', exact: true }).click();
  await press(page, 'Done');
  await expect(page.getByRole('button', { name: /^Change the time for Sat 16 Jan/ })).toHaveText('1:00 PM');
  await expectRoomBetween(page, 'the date vote picker');
  await press(page, 'Use 2 dates');
  await addPeople(page, ['Mia', 'Sam']);
  await press(page, 'Create');
  await tap(page, 'Pizza');
  await press(page, 'Vote');
  await press(page, 'Share');
  const link = await linkOn(page);

  const mia = await joinAs(browser, link, 'Mia');
  await expect(mia.page.getByRole('heading', { name: 'When works, Mia?' })).toBeVisible();
  await mia.page.getByRole('checkbox', { name: /Sat 16 Jan/ }).click();
  await press(mia.page, 'Next');
  await expect(mia.page.getByRole('heading', { name: 'Where from, Mia?' })).toBeVisible();
  await press(mia.page, 'Use my location');
  await expect(mia.page.getByText('From your location')).toBeVisible();
  await press(mia.page, 'Continue');
  await voteFor(mia.page, 'Pizza');

  await page.reload();
  await press(page, 'Set the date');
  await expect(page.getByRole('radio', { name: /Sat 16 Jan.*Most votes/ })).toBeChecked();
  await expectRoomBetween(page, 'the set the date screen');
  await press(page, 'Set Sat 16 Jan');
  await expect(page.getByRole('button', { name: 'Find places' })).toBeVisible();

  await mia.page.reload();
  await expect(mia.page.getByText("You picked this date, so you're down as going.")).toBeVisible();

  // Sam arrives after the date vote and goes straight to the fixed-date steps.
  const sam = await joinAs(browser, link, 'Sam');
  await expect(sam.page.getByText('The date is already set.')).toBeVisible();
});

test('two-step: turning it on shows a QR code and recovery codes, and the next sign-in asks for a second proof', async ({ page }) => {
  await signIn(page, 'host-2fa@example.com');
  await page.goto(`${APP}/account`);
  await tap(page, 'Updates and sign-in');
  await expectRoomBetween(page, 'updates and sign-in');
  await tap(page, 'Two-step');
  await press(page, 'Set up');
  await expect(page.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible();
  const key = (await page.locator('body').innerText()).match(/[A-Z2-7]{32}/)![0];
  await typeCode(page, totp(key));
  await expect(page.getByRole('heading', { name: 'Recovery codes' })).toBeVisible();
  await press(page, 'Saved them');

  await press(page, 'Sign out');
  await page.locator('input[type=email]').fill('host-2fa@example.com');
  await press(page, 'Continue');
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await typeCode(page, await emailedCode(page, 'host-2fa@example.com'));
  await expect(page.getByRole('heading', { name: 'Authenticator code' })).toBeVisible();
  await expect(atHome(page)).toHaveCount(0); // the email code alone isn't enough
  await typeCode(page, totp(key, Date.now() + 30_000)); // the next code: one already used cannot be used again
  await expect(atHome(page)).toBeVisible();
});

test('the app links to the privacy notice and terms on the landing site', async ({ page }) => {
  await page.goto(APP);
  await expect(page.locator('a[href="/api/legal/privacy"]')).toBeVisible();
  const res = await page.request.get(`${APP}/api/legal/terms`, { maxRedirects: 0 });
  expect(res.status()).toBe(302);
  expect(res.headers().location).toBe('http://localhost:5174/terms');
});

test('emails: a guest opts in and confirms, the host hears the votes are in, the guest hears it is on and can stop', async ({ page, browser }) => {
  const { mailsTo } = await import('./helpers');
  await signIn(page, 'host-mail@example.com');
  const link = await hostMeetup(page, ['Mia']);

  const mia = await joinAs(browser, link, 'Mia');
  await reply(mia.page, 'Going');
  await voteFor(mia.page, 'Pizza');

  // Mia asks for updates. Nothing but a confirmation goes out until she confirms.
  await expect(mia.page.getByText('When the place is set')).toBeVisible();
  await press(mia.page, 'Email');
  await mia.page.getByLabel('Your email').fill('mia-mail@example.com');
  await press(mia.page, 'Send updates');
  await expect(mia.page.getByText('Check m•••@example.com to confirm.')).toBeVisible();
  const confirm = (await mailsTo(page, 'mia-mail@example.com')).at(-1)!;
  expect(confirm.subject).toBe('Confirm email updates for Midnight poetry party');

  // She opens the link on another device. The secret leaves the address bar straight away.
  const other = await (await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })).newPage();
  await other.goto(confirm.text.match(/http\S+\?confirm=\S+/)![0]);
  await expect(other.getByRole('status')).toHaveText('Email updates are on.');
  expect(other.url()).not.toContain('confirm=');
  await mia.page.reload();
  await expect(mia.page.locator('.updates').getByText(/^Email updates/)).toBeVisible();

  // The host was told the votes are in, and never sees Mia's address.
  expect((await mailsTo(page, 'host-mail@example.com')).map((m) => m.subject)).toContain('The food votes are in for Midnight poetry party');
  await page.reload();
  await expect(page.getByText('mia-mail@example.com')).toHaveCount(0);
  await press(page, 'Use my location');
  await expect(page.getByText('From your location')).toBeVisible();
  await press(page, 'Find places');
  await tap(page, 'Star Table');
  await press(page, 'Lock in Star Table');
  await expect(page.getByText('Midnight poetry party is on')).toBeVisible();

  const news = (await mailsTo(page, 'mia-mail@example.com')).at(-1)!;
  expect(news.subject).toBe('It is on: Midnight poetry party');
  expect(news.text).toContain('Star Table');
  await other.goto(news.text.match(/http\S+\?stop=\S+/)![0]);
  await expect(other.getByRole('status')).toHaveText('Email updates are off.');
  await mia.page.reload();
  await expect(mia.page.getByText('If the plan changes')).toBeVisible();

  // A host can switch their own emails off.
  await page.goto(`${APP}/account`);
  await tap(page, 'Updates and sign-in');
  const toggle = page.getByRole('switch', { name: /^Email/ });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
});

test('telegram: a guest and the host connect, and get the same update as email, laid out like it', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const { mailsTo, pressStartInTelegram, telegramTo } = await import('./helpers');
  const hostEmail = `host-tg-${Date.now()}@example.com`; // fresh each run, so a retry starts clean
  const guestEmail = `mia-tg-${Date.now()}@example.com`;
  await signIn(page, hostEmail);

  // The host connects Telegram under Account.
  await page.goto(`${APP}/account`);
  await tap(page, 'Updates and sign-in');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const hostLink = await page.getByRole('link', { name: 'Open Telegram' }).getAttribute('href');
  expect(hostLink).toMatch(/^https:\/\/t\.me\/ZorionDemoBot\?start=[A-Za-z0-9_-]{32}$/);
  await pressStartInTelegram(page, hostLink!, 7001);
  await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 10_000 });
  expect((await telegramTo(page, 7001)).at(-1)!.text).toContain("Connected. You'll get updates about meetups you host here.");

  await page.goto(APP);
  const link = await hostMeetup(page, ['Mia']);
  const mia = await joinAs(browser, link, 'Mia');
  await reply(mia.page, 'Going');
  await voteFor(mia.page, 'Pizza');

  // Mia picks Telegram, then email as well.
  await press(mia.page, 'Telegram');
  const miaLink = await mia.page.getByRole('link', { name: 'Open Telegram' }).getAttribute('href');
  await pressStartInTelegram(mia.page, miaLink!, 7002);
  await mia.page.reload();
  await expect(mia.page.locator('.updates').getByText(/^Telegram updates/)).toBeVisible();
  await expect(mia.page.locator('.updates')).toContainText('On');
  await press(mia.page, 'Add');
  await mia.page.getByLabel('Your email').fill(guestEmail);
  await press(mia.page, 'Send updates');
  await expect(mia.page.getByText(/to confirm\./)).toBeVisible(); // the request has finished, so the email is out
  const confirm = (await mailsTo(page, guestEmail)).at(-1)!;
  await mia.page.goto(confirm.text.match(/http\S+\?confirm=\S+/)![0]);
  await expect(mia.page.locator('.updates').getByText(/^Email updates/)).toBeVisible();

  // The host heard the votes are in on both channels, worded the same.
  const hostMail = (await mailsTo(page, hostEmail)).find((m) => m.subject.startsWith('The food votes are in'))!;
  const hostTg = (await telegramTo(page, 7001)).filter((m) => m.subject.startsWith('The food votes are in')).at(-1)!; // the chat is shared across retries
  expect(hostTg.subject).toBe(hostMail.subject);
  expect(hostTg.text.split('\n').slice(0, -1)).toEqual(hostMail.text.split('\n').slice(0, -1));
  expect(hostTg.text.split('\n').at(-1)).toMatch(/, or send \/stop\.$/);

  // It is on: Mia gets it on both.
  await page.reload();
  await press(page, 'Use my location');
  await expect(page.getByText('From your location')).toBeVisible();
  await press(page, 'Find places');
  await tap(page, 'Star Table');
  await press(page, 'Lock in Star Table');
  await expect(page.getByText('Midnight poetry party is on')).toBeVisible();
  const mail = (await mailsTo(page, guestEmail)).at(-1)!;
  const tg = (await telegramTo(page, 7002)).at(-1)!;
  expect(tg.subject).toBe('It is on: Midnight poetry party');
  expect(tg.subject).toBe(mail.subject);
  expect(tg.text.split('\n').slice(0, -1)).toEqual(mail.text.split('\n').slice(0, -1));
  expect(tg.text.split('\n').at(-1)).toBe('Send /stop to stop these updates.');

  // Stopping Telegram leaves email on.
  const updates = mia.page.locator('.updates .r');
  await mia.page.reload();
  await updates.filter({ hasText: 'Telegram updates' }).getByRole('button', { name: 'Stop' }).click();
  await expect(updates.filter({ hasText: 'Telegram updates' }).getByRole('button', { name: 'Add' })).toBeVisible();
  await expect(updates.filter({ hasText: 'Email updates' }).getByRole('button', { name: 'Stop' })).toBeVisible();
});

test('while the app loads, the page behind the word spans the whole screen', async ({ page }) => {
  let go = () => {};
  const held = new Promise<void>((done) => { go = done; });
  await page.route('**/api/auth/me', async (r) => { await held; await r.continue(); });
  await page.goto(APP);
  await expect(page.getByText('Loading')).toBeVisible();
  const wide = page.viewportSize()!.width;
  expect((await page.locator('.deck').boundingBox())!.width).toBe(wide); // the fade is drawn on this, so it must not shrink to the word
  await page.screenshot({ path: '/tmp/loading.png' });
  go();
  await expect(page.getByRole('heading', { name: 'Good fortune, fair walk.' })).toBeVisible();
});

test('on a desktop the page gets most of the window, in two columns, and the main button needs no scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await signIn(page, `desk-${Date.now()}@example.com`);
  await tap(page, 'New meetup');
  await page.getByPlaceholder('Name it').fill('Desk lunch');
  await addPeople(page, ['Mia', 'Theo']);
  const box = async (l: ReturnType<typeof page.locator>) => (await l.boundingBox())!;
  const name = await box(page.getByPlaceholder('Name it')), side = await box(page.getByText("Who's coming"));
  expect(side.x).toBeGreaterThan(name.x + name.width); // beside the name, not under it
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeInViewport({ ratio: 1 });
  // The drawn ring stands in the middle of the city's part, so that says where the city begins.
  const ring = await box(page.locator('.flatring > span'));
  const middle = ring.x + ring.width / 2;
  expect((1280 - middle) * 2).toBeLessThan(1280 * 0.4);

  await page.locator('.pill[aria-pressed=true]').first().click();
  await expect(page.getByRole('button', { name: 'Set', exact: true })).toBeInViewport({ ratio: 1 });
  expect((await box(page.getByRole('radio', { name: 'Evening' }))).x).toBeGreaterThan((await box(page.getByText('Sun', { exact: true }))).x);
  await press(page, 'Set');

  // Two at once on Home: the next one leads, whichever was made first.
  await press(page, 'Create');
  await expect(page.getByRole('heading', { name: 'Your vote' })).toBeVisible();
  await page.evaluate(async () => {
    const at = new Date(Date.now() + 40 * 864e5).toISOString();
    await fetch('/api/meetups', { method: 'POST', headers: { 'content-type': 'application/json', 'x-zorion': '1' }, body: JSON.stringify({ name: 'Far away', timeZone: 'Asia/Singapore', startsAt: at, dateOptions: [], ballot: [{ key: 'pizza' }], travelMode: 'walk', guestTravel: false, invitees: ['Bo'] }) });
  });
  await page.goto(APP);
  await expect(page.getByRole('heading', { level: 1, name: 'Desk lunch' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Coming up' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Far away', exact: true })).toBeVisible();

  // A narrower window goes back to one column, with the button kept in reach.
  await page.setViewportSize({ width: 1000, height: 700 });
  await tap(page, 'New meetup');
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeInViewport({ ratio: 1 });
});
