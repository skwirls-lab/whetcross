import { expect, test } from '@playwright/test';
import { createUser, signIn } from './helpers';

test('assistant: a question gets an answer with Scripture from the app\'s own text, the AI label, and a count that goes down', async ({ page }) => {
  const user = await createUser('Asker');
  await signIn(page, user);
  await page.getByRole('navigation', { name: 'Shortcuts' }).getByRole('link', { name: 'Ask' }).click();
  await expect(page.getByRole('heading', { name: 'Bible assistant' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What would you like to look into?' })).toBeVisible();
  await expect(page.getByText(/^(100 of 100 left today|Up to 100 requests a day)$/)).toBeVisible();

  await page.getByRole('textbox', { name: 'Your question' }).fill('What does the Bible say about worry?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const conversation = page.getByRole('list', { name: 'Conversation' });
  await expect(conversation.getByText('What does the Bible say about worry?')).toBeVisible();
  // The model's words, with its inline reference turned into a link to the reader.
  await expect(conversation.getByText(/God invites his people to bring their cares to him/)).toBeVisible({ timeout: 30_000 });
  await expect(conversation.getByRole('link', { name: '1 Pet 5:7' })).toHaveAttribute('href', '/read/1PE/5?v=7');
  // Scripture itself is rendered by the app from its Bible data (KJV here), not written by the model.
  const philippians = conversation.getByRole('figure', { name: /Philippians 4:6[-–]7 KJV/ }).first();
  await expect(philippians).toContainText('Be careful for nothing; but in every thing by prayer and supplication with thanksgiving');
  await expect(philippians.getByRole('link', { name: /Read in context/ })).toHaveAttribute('href', '/read/PHP/4?v=6-7');
  await expect(conversation.getByRole('figure', { name: /Matthew 6:25[-–]34 KJV/ })).toContainText('Take no thought for your life');
  await expect(conversation.getByText('AI-generated. Test everything against Scripture.')).toBeVisible();
  await expect(page.getByText('99 of 100 left today')).toBeVisible();

  // A suggested follow-up continues the conversation and uses another request.
  await page.getByRole('group', { name: 'Suggested follow-up questions' }).getByRole('button', { name: 'Show me a psalm for anxious days' }).click();
  await expect(conversation.getByText('You: Show me a psalm for anxious days')).toBeVisible();
  await expect(conversation.getByText('AI-generated. Test everything against Scripture.')).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByText('98 of 100 left today')).toBeVisible();

  // The conversation is kept, privately, and the count survives a reload.
  await page.reload();
  await expect(page.getByText('98 of 100 left today')).toBeVisible();
  await page.getByRole('button', { name: 'Past conversations' }).click();
  const past = page.getByRole('dialog', { name: 'Past conversations' });
  await past.getByRole('button', { name: /What does the Bible say about worry/ }).first().click();
  await expect(page.getByRole('list', { name: 'Conversation' }).getByRole('figure', { name: /Philippians 4:6[-–]7 KJV/ }).first()).toBeVisible();
  await expect(page.getByRole('list', { name: 'Conversation' }).getByText('You: Show me a psalm for anxious days')).toBeVisible();
});

test('assistant: when the model fails, the person is told and can try again', async ({ page }) => {
  const user = await createUser('Retry');
  await signIn(page, user);
  await page.goto('/assistant');
  await page.getByRole('textbox', { name: 'Your question' }).fill('MODELERROR please');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('AI-generated. Test everything against Scripture.')).toHaveCount(0);
});
