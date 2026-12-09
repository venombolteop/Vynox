// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

/** Topic context is separate from command examples and never changes a group's settings. */
export const groupGuideContext: Readonly<Record<string, readonly [where: string, permissions: string, check: string]>> = {
  admin: ['Group', 'Named admin and bot need Telegram ban rights.', 'Use a reply or explicit target. When an Undo button is offered, it lasts five minutes; undoing a ban does not add the member back.'],
  mutes: ['Group', 'Named admin and bot need Telegram restrict rights.', 'Timed commands take durations such as 30m or 1h. Check the result card before using Undo.'],
  warnings: ['Group', 'Warning changes require a verified admin.', 'Warnings are stored in this group only. /warns shows the record; it does not change it.'],
  messages: ['Group or forum topic', 'Pin/delete rights depend on the action and are checked for the bot and admin.', 'Purge operates on a reply-based range within one topic. Deleted messages cannot be restored by Undo.'],
  roles: ['Group', 'Changes require matching Telegram promote or invite rights.', 'The bot cannot grant rights it does not hold. Public admin lookup is separate from editing roles.'],
  protection: ['Group', 'Changing locks requires a verified admin with the appropriate rights.', 'Use /locktypes first. Locks remove matching messages; they do not mute users.'],
  flood: ['Group', 'Administration required to change the threshold or action.', 'Use /flood to see the current threshold and action together before enabling enforcement.'],
  blacklist: ['Group', 'Editing requires a verified admin.', 'Turning enforcement off preserves the saved trigger list so it can be reviewed later.'],
  access: ['Group and a linked channel for force-subscribe', 'Verified admin for changes; the bot needs the matching rights.', 'Use /fsub to check the current gate. Joining is checked before enforcement; this bot does not mute for force-subscribe.'],
  filters: ['Group', 'A verified admin with delete-message rights manages filters.', 'Trigger names are group-specific. Keep the source message for a copied media filter. /stop removes a filter; /end stops music.'],
  reports: ['Source group, with an optional separate logger', 'Admins enable reports and link loggers; members can report when enabled.', 'Set up the logger from the source group, then /reports on. The bot needs permission to post to the destination.'],
  notes: ['Group', 'Members can read notes; write and delete require admin.', 'Use /notes to browse saved names. Replying or using a hashtag does not create a note.'],
  faq: ['Source and destination groups', 'Verified admins preview, export, import or revoke a pack.', 'Import skips existing note names. Review the preview before applying it.'],
  rules: ['Group', 'Anyone can read; verified admins change rules or presets.', 'Presets preview first. Use /fixgroup after setup to check whether Telegram rights are missing.'],
  welcome: ['Group', 'Anyone can set their own AFK status; goodbye settings require admin.', 'Your next ordinary message can clear AFK. Only departure messages are configurable here.'],
  karma: ['Group', 'Members vote; admins toggle karma and recap.', 'Vote by replying to someone else. /rewind share omits member names.'],
  moment: ['Group', 'The original message author must consent; remixes can require both authors.', 'Reply to the exact quote you want to use. Nothing is published until the required approvals are in.'],
  stickers: ['DM or group with media access', 'You must have access to the source media; publishing depends on Telegram.', 'Reply to the actual sticker, image, GIF or video. Copying a full pack shows a preview before publishing.'],
  media: ['DM or group', 'Members can request images.', 'Only SFW artwork is used. A spoiler can hide a preview but does not perform age verification.'],
  lookup: ['DM or group', 'Members can look up public titles and characters.', 'Use a full name or, for Pokémon, its number. Lookup failures do not change group settings.'],
  profiles: ['DM or group', 'Only fields Telegram exposes to the bot can be shown.', 'A reply targets that member; an explicit username is not replaced by your own profile.'],
  fun: ['DM or group; group only for /couple', 'Members can use these commands.', 'Random results are for fun; the group pair stays the same for the UTC day.'],
  text: ['DM or group', 'Members can format text or create a link button.', 'Use a real, trusted URL. A link button does not change where the site leads.'],
  bot: ['DM or group', 'Deploy controls and diagnostic exports are restricted to the configured bot owner.', 'Use /status or /stats for normal checks; /updatestatus in DM shows the deployment result.'],
};
