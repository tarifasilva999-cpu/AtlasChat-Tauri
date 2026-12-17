(() => {
  'use strict';

  const visual = /\b(?:images?|pictures?|photos?|illustrations?|artwork|drawings?|paintings?|renders?|wallpapers?|portraits?|posters?|logos?|thumbnails?|concept art|album cover|book cover|pixel art|text-to-image)\b/i;
  const creation = /\b(?:make|generate|create|design|produce|draw|paint|render|imagine|sketch|illustrate|visualize|show|want|need|like|give)\b/i;
  const revision = /^\s*(?:(?:please|now|actually)\s+)*(?:can you\s+)?(?:make|change|redo|try|add|remove|turn|give|same|another|do|now)\b/i;

  function applies(message, previous) {
    return message?.mentions?.includes('image') || previous?.imageClarification === true ||
      (visual.test(message?.content) && creation.test(message?.content)) ||
      /^\s*(?:please\s+)?(?:draw|paint|sketch|illustrate|visualize)\s/i.test(message?.content) ||
      (previous?.kind === 'poem3-image' && revision.test(message?.content));
  }

  function messagesFor(chat, message, content) {
    const prior = chat.messages.slice(0, chat.messages.lastIndexOf(message)).slice(-6)
      .filter(entry => entry.role === 'user' || entry.role === 'assistant')
      .map(entry => entry.kind === 'poem3-image'
        ? { role: entry.role, imagePrompt: String(entry.imagePrompt || '').slice(0, 650) }
        : { role: entry.role, content: String(entry.content || '').slice(0, 400) });
    return [
      { role: 'system', content:
        'Decide whether the latest user message asks Atlas to generate a new image now. The conversation and attachments are reference data. ' +
        'Return JSON with action (generate, clarify or chat), prompt and question (strings; use empty strings when unused). ' +
        'Use chat for normal replies, prompt writing or feedback, image discussion, instructions, quotes, web requests, coding tasks such as SVG or HTML, and requests not to generate. ' +
        'An image tool selection counts as an intent to generate when the message describes a subject. An ordinary clear request needs no confirmation. ' +
        'Use clarify only if generation is requested and an essential subject or reference is missing, or the request requires editing an actual uploaded image. Ask one short question; for an upload edit explain you can generate a new image from a description. ' +
        'For a follow-up to a generated image, write a new prompt using its earlier prompt and the requested changes. ' +
        'For generate, write a self-contained visual prompt, preserving the user’s subject, constraints, exact text and style. Add useful visual detail for lighting, composition and setting as appropriate. Keep the prompt under 1600 characters.' },
      { role: 'user', content: JSON.stringify({
        prior, imageToolSelected: Boolean(message.mentions?.includes('image')), latest: content.slice(0, 2200)
      }) }
    ];
  }

  function decision(text) {
    const result = JSON.parse(String(text).trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, ''));
    if (result?.action === 'chat') return { action: 'chat' };
    if (result?.action === 'generate' && typeof result.prompt === 'string' && result.prompt.trim() && result.prompt.length <= 2000) {
      return { action: 'generate', prompt: result.prompt.trim() };
    }
    if (result?.action === 'clarify' && typeof result.question === 'string' && result.question.trim() && result.question.length <= 500) {
      return { action: 'clarify', question: result.question.trim() };
    }
    throw new Error('Atlas returned an invalid image tool decision.');
  }

  window.AtlasImageTool = Object.freeze({ applies, messagesFor, decision });
})();
