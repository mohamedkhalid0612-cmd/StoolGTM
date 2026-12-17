/**
 * CR-018 phase F3: the fixed rules that read a reply BEFORE any AI does (contract: lib/contracts/replies.ts, project-docs/cr018-kickoff.md "code first"). Pure: no network, no store, no clock, no
 * logging. Every rule is a plain word list with a test (lib/domain/reply-rules.test.ts), so the stop rule can be checked by reading it.
 *
 *   `stopRule(text)`          UNSUBSCRIBE, COMPLAINT or null. Any wording of "stop", "unsubscribe", "remove me", "do not contact", "leave me alone", "this is spam", a privacy or legal
 *                             complaint, in English and the common German, French and Spanish forms. When it says UNSUBSCRIBE or COMPLAINT the AI's opinion is not asked for the class.
 *   `handOverReasons(text)`   the reasons a person must read the reply, found in code (price or contract, legal or privacy, "are you a bot", not English, unclear, a special request, angry words).
 *   `readRules(text)`         both of the above and the booking cue, in one value that holds NO text, so it can be passed around and tested.
 *   `decideClass(rules, ai)`  the final class: the stop rule wins; otherwise the AI's class if its answer is valid and confident (a stop the AI found keeps its class, source "ai" and goes to a person);
 *                             the code's reasons are only ever added to.
 *
 * Which way a doubt goes: a STOP is the one step that is hard to undo (the contact is blocked for good, the company is suppressed, a complaint pauses Autopilot). So a wording that is negated RIGHT
 * before it ("please do not stop", "I do not want to unsubscribe"), conditional ("if you stop..."), or only a near miss ("stop by our booth", "we have no spam problem") is NOT a stop. Such a doubtful
 * wording is not ignored: it hands the reply over to a person (reason UNCLEAR), because a person reading it costs a minute and a wrong stop costs a customer. But a negation that stands further back
 * ("never heard of you stop messaging me") does not cancel the stop, and one plain stop wording anywhere in the text is a stop: a missed stop is a harm to the sender's name, a false one costs one lead.
 * Invisible characters are removed first ("stop\u200Bmessaging me" is a stop), and a text of several words with no English word at all is handed over as NOT_ENGLISH (a stop in a language no list knows).
 *
 * Privacy: these functions read a reply text and return only fixed codes and booleans. Nothing returned or thrown holds a piece of the text.
 */
import { AiReplyClassification, HAND_OVER_REASONS, REPLY_ANSWERABLE_CLASSES, type HandOverReason, type ReplyClass } from "@/lib/contracts";

export type StopClass = "UNSUBSCRIBE" | "COMPLAINT";

// ---------------------------------------------------------------------------------------------------------------------
// Reading the text
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Characters nobody sees: zero-width space, joiners and marks, the soft hyphen, the byte-order mark, the bidi marks and isolates, the word joiner and invisible operators, and the Arabic letter mark
 * (the same family the answer rules strip in `prep`). A text with one inside a word ("st​op") must read like the word without it.
 */
const INVISIBLE = /[­؜᠎​-‏‪-‮⁠-⁤⁦-⁯﻿\u{e0000}-\u{e007f}]/gu;

/** The folding, with `gap` put in place of every invisible character ("" joins the letters around it, " " keeps the words around it apart). */
function foldWith(text: string, gap: string): string {
  return text
    .normalize("NFKD")
    .replace(INVISIBLE, gap)
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/[‘’‛`´]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Lower case, no accents (so "désabonner" and "desabonner" are one word), no invisible characters, one kind of apostrophe, one space. Letters of other alphabets are left as they are. */
export function fold(text: string): string {
  return foldWith(text, "");
}

/** A word list entry that must stand on its own: not in the middle of a longer word. The text is folded, so the letters it compares are a to z and 0 to 9. */
const word = (source: string): RegExp => new RegExp(`(?<![a-z0-9])(?:${source})(?![a-z0-9])`, "g");

/** Where a match starts, as a count of characters of the folded text. */
function matches(re: RegExp, text: string): number[] {
  const found: number[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    found.push(m.index);
    if (m[0] === "") re.lastIndex += 1;
  }
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------
// The stop rule
// ---------------------------------------------------------------------------------------------------------------------

/** A small word that may stand between a negation and the stop wording without changing what it means: "do not ever stop", "don't you stop", "never just stop". */
const NEGATION_FILLER = "(?:ever|just|you|please|really|now|yet|simply|actually|even|suddenly|again)";
/** "do not WANT TO unsubscribe", "never ASKED YOU TO stop": a verb of wishing, needing or asking (and who) that hands the stop wording to the negation as its infinitive. */
const NEGATION_WISH = "(?:want|wanted|need|needed|have|had|like|wish|intend|expect|mean|plan|ask|asked|dare|care|try|going|got|supposed|ought)(?:\\s+(?:you|me|us|them|anyone|him|her))?\\s+to";
/** The verb a wording may start AFTER: "don't REMOVE me from the list" is read as the wordings "remove me" and "me from your list", and the negation covers both. */
const NEGATION_VERB = "(?:remove|take|delete|erase|strike|cross|drop|get|keep|leave|put)";
/**
 * The words that turn a stop wording around when they stand DIRECTLY before it: "please do not stop sending me updates", "I do not want to unsubscribe". Directly means: at most one small filler word,
 * "want to" and its kind, and one verb of removing, between the negation and the wording. A negation that stands further back belongs to something else ("never heard of you stop messaging me", "I dont want this stop
 * contacting me", "no need to reach out again stop messaging me"): there the stop wording is a stop. A false stop costs one lead; a missed stop is a harm to the sender's name.
 */
const NEGATION = new RegExp(
  `(?:\\b(?:don'?t|dont|do not|does not|doesn'?t|did not|didn'?t|never|no need to|need not|won'?t|will not|wouldn'?t|would not|can'?t|cannot|can not|shouldn'?t|should not|not to|no way to)\\b(?:\\s+${NEGATION_FILLER})?(?:\\s+${NEGATION_WISH})?(?:\\s+${NEGATION_VERB})?|\\bnot(?:\\s+(?:a|an|the|${NEGATION_FILLER}))?(?:\\s+${NEGATION_WISH})?(?:\\s+${NEGATION_VERB})?)\\s*$`,
);
/** The words that make a stop wording a condition or a question about someone else's wish, not a request: "if you stop...", "whether to unsubscribe". */
const CONDITION = /\b(?:if|unless|in case|whether|should you|should i|wenn|falls|si)\b/;
/** "if you could stop", "if you would please remove me", "if possible, unsubscribe me": an "if" that is a polite way to ask. It is a request, not a condition. */
const POLITE_IF = /\b(?:if|when) (?:you (?:could|would|can|please|kindly|don'?t mind|wouldn'?t mind|do not mind|are able to|were able to)|possible|it'?s possible|it is possible|at all possible|it'?s not too much (?:trouble|to ask)|it is not too much (?:trouble|to ask))\b/g;
/** A condition counts only when it stands within this many words before the wording; further back, the "if" belongs to another thought. */
const CONDITION_REACH_WORDS = 6;

/** The text before a match back to the last sentence or clause mark: the only part that may negate or condition the match. */
function clauseBefore(text: string, at: number): string {
  const before = text.slice(Math.max(0, at - 60), at);
  const cut = Math.max(before.lastIndexOf("."), before.lastIndexOf("!"), before.lastIndexOf("?"), before.lastIndexOf(";"), before.lastIndexOf(":"), before.lastIndexOf(","), before.lastIndexOf("\n"));
  return before.slice(cut + 1);
}

/** True when the clause before a wording negates it (directly) or makes it a condition (within reach). */
function turnedAround(clause: string): boolean {
  if (NEGATION.test(clause)) return true;
  const near = clause.replace(POLITE_IF, " ").trim().split(/\s+/).slice(-CONDITION_REACH_WORDS).join(" ");
  return CONDITION.test(near);
}

/** Wordings that mean "leave me alone": the contact is blocked, the thread is closed, nothing else happens. */
const UNSUBSCRIBE_LIST: readonly RegExp[] = [
  // English
  word("unsubscrib\\w*|unsub|opt(?:ed|ing)?[- ]?out|de-?subscrib\\w*"),
  word("remove (?:me|us|my (?:name|e-?mail|details|profile|number|info|information|contact|address)|our (?:name|e-?mail|details|company|address|number|info|information))"),
  word("take (?:me|us|my (?:name|e-?mail)|our (?:name|e-?mail|company)) (?:off|out of)"),
  word("(?:delete|erase) (?:me|us)(?! a\\b)"),
  word("(?:me|us) (?:off|from|out of) (?:your|the|this|that) (?:\\w+ ){0,2}(?:list|lists|database|crm)"),
  word("cease (?:all )?(?:contact|communication|communications|correspondence|messaging)"),
  word("(?:stop|quit|cease) (?:messaging|contacting|e-?mailing|emailing|writing|texting|sending|following up|following|reaching out|pinging|bothering|calling|dming|mailing|harassing|spamming|annoying|pestering)"),
  word("(?:stop|cease) (?:it|this|that|now|right now|immediately|all of this|all this|these)"),
  word("(?:please |kindly |pls )(?:stop|cease)(?= ?(?:[.!,;?]|$))"),
  word("(?:do not|don'?t|dont|never|no longer want you to|do not ever|don'?t ever) (?:contact|message|e-?mail|email|write|text|call|ring|reach out|reach|dm|mail|ping|bother|disturb|approach|solicit|follow up|follow)(?: to)?(?:(?= (?:me|us|again|anymore|any more|further|more|here|at all|ever)\\b)|(?= ?(?:[.!,;?]|$)))(?! (?:me|us) off)"),
  word("(?:no more|no further|no additional|no future|nothing further|nothing more|no need for any more|stop all) (?:messages?|e-?mails?|emails?|mails?|messaging|contact|follow[- ]?ups?|outreach|notes|dms?|texts?|calls?|notifications?|updates?|solicitations?|communications?|correspondence)"),
  word("leave (?:me|us) (?:alone|be|in peace)"),
  word("(?:dnc|do not call list|do not contact list|do not email list|do-not-contact|do-not-call)"),
  word("(?:fuck|f\\*+k|piss|bugger|sod|buzz) off|(?:fuck|f\\*+k|screw) you|get off my back"),
  // German
  word("abmelden|abbestellen|austragen|ausgetragen|abgemeldet|abmeldung"),
  word("aus (?:dem|ihrem|ihren|ihrer|eurem|euren|der) (?:\\w+[- ]?)?(?:verteiler|mailingliste|newsletter|liste|datenbank|kontaktliste|adressliste)"),
  word("kontaktier\\w* sie (?:mich|uns) (?:bitte )?nicht (?:mehr|weiter)|kontaktiere (?:mich|uns) nicht (?:mehr|weiter)"),
  word("(?:schreiben|schicken|senden|mailen|melden|rufen|belastigen|ansprechen) sie (?:mir|uns|mich) (?:bitte )?(?:nicht mehr|nie wieder|nicht weiter)"),
  word("nicht mehr (?:kontaktieren|anschreiben|schreiben|anrufen|belastigen|ansprechen|mailen|anmailen|kontaktiert|angeschrieben)|nicht (?:mehr )?kontaktiert werden"),
  word("keine? (?:weiteren?|neuen?|zusatzlichen?|unerwunschten?) (?:nachrichten|mails|e-?mails|werbung|anfragen|kontaktaufnahmen?|anrufe|zuschriften)|keine (?:nachrichten|mails|e-?mails|werbung|anfragen|anrufe) mehr"),
  word("lass(?:en)? sie (?:mich|uns) (?:bitte )?(?:in ruhe|zufrieden)|lass mich (?:bitte )?(?:in ruhe|zufrieden)|lasst uns in ruhe"),
  word("horen? sie (?:bitte )?(?:sofort )?auf|hor auf|hort auf|unterlassen sie (?:weitere |jede )?(?:kontaktaufnahme|nachrichten|werbung|zusendung)|stoppen sie"),
  word("(?:entfernen|streichen) sie (?:mich|uns)|(?:nehmen|entfernen) sie (?:mich|uns) (?:bitte )?(?:aus|von)"),
  // French
  word("(?:se )?desabonn\\w+|desinscri\\w+"),
  word("ne (?:me|nous) (?:contactez|contacter|ecrivez|ecrire|envoyez|envoyer|derangez|deranger|sollicitez|solliciter|relancez|relancer) (?:plus|pas)|ne plus (?:me|nous) (?:contacter|ecrire|envoyer|deranger|solliciter|relancer)"),
  word("plus (?:aucun|de) (?:message|mail|e-?mail|courriel|contact|sollicitation)s?"),
  word("(?:arretez|cessez|arrete|cesse) (?:de |d')(?:m'|me |nous )?(?:ecrire|contacter|envoyer|harceler|solliciter|deranger|relancer|spammer)|arretez (?:svp|s'il vous plait|ca|cela|tout|maintenant)"),
  word("laissez[- ](?:moi|nous) (?:tranquille|en paix)"),
  word("(?:retirez|supprimez|enlevez|rayez|effacez)[- ](?:moi|nous)"),
  // Spanish
  word("(?:darme|darnos|date|dese|den) de baja|(?:cancelar|anular) (?:mi |la |nuestra )?suscripcion"),
  word("no (?:me|nos) (?:contacten|contactes|contacte|escriban|escribas|escriba|envien|envies|envie|molesten|molestes|moleste|llamen|llames|llame|vuelvan a)"),
  word("dej(?:e|en|a|ad) de (?:escribirme|escribirnos|contactarme|contactarnos|molestarme|molestarnos|enviarme|enviarnos|llamarme|llamarnos|acosarme)"),
  word("no (?:quiero|queremos) (?:recibir|mas) (?:mas )?(?:mensajes|correos|emails|e-?mails|publicidad|propaganda|llamadas)|no mas (?:mensajes|correos|emails|publicidad|llamadas)"),
  word("(?:dejame|dejenme|dejanos|dejenos) en paz"),
  word("(?:quitenme|quitame|eliminenme|eliminame|borrenme|borrame|saquenme|sacame) (?:de|del|su|la|esta)"),
];

/** Wordings that are an accusation or a threat: the contact is blocked, the thread is handed to a person and Autopilot pauses. A request to erase one's data is here too (a privacy request). */
const COMPLAINT_LIST: readonly RegExp[] = [
  // spam and scam
  word("(?:(?:this|that|it|these|those|all (?:of )?(?:this|that|these)) (?:is|are|was|looks like|seems like|feels like|sounds like)|it's|that's) (?:just |only |pure |total |complete |nothing but |a lot of |more )?(?:spam|spammy|a scam|scam|junk(?: mail)?)(?! (?:filter|folder|box|score|settings?|problem|protection|issue|check|detection|inbox|trap|list))"),
  word("(?:you|you'?re|you are|youre|your (?:messages?|e-?mails?|emails?|notes?|dms?|outreach) (?:is|are)) (?:just |only )?(?:spam|spamming|a spammer|spammers|spammy)"),
  word("spamming (?:me|us|my|our)|spam(?:s|med)? (?:me|us)|(?:stop|quit|cease) spamming"),
  word("(?:report(?:ed|ing)?|flag(?:ged|ging)?|mark(?:ed|ing)?) (?:you |this |it |your (?:message|account|profile) |(?:the )?(?:message|account|profile) )?(?:as|for) (?:spam|abuse|harassment|phishing)"),
  word("(?:(?:this|that|it) (?:is|looks like|seems like|looks|seems)|it's|that's|you're|you are|youre) (?:a |an )?(?:scam|scammer|scammers|phishing|fraud|fraudster|fraudulent)"),
  // harassment, threats
  word("harass(?:ment|ing|ed|es)?|stalk(?:ing|er|ed)?"),
  word("(?:i(?:'ll| will|'m going to| am going to| have|'ve|'m| am)?|we(?:'ll| will| have|'ve)?) (?:report(?:ed|ing)?|block(?:ed|ing)?) (?:you|your (?:account|profile|messages?|behaviou?r))"),
  word("report(?:ed|ing)? (?:this|it) (?:to (?:linkedin|the (?:police|authorities|authority|regulator|ico|cnil)|(?:the )?data protection)|as (?:spam|abuse|harassment|phishing))"),
  word("legal action|sue you|suing you|lawsuit|cease and desist|take you to court|legal steps|legal proceedings|legal consequences|call (?:the )?police|contact (?:the )?(?:police|authorities)|go to (?:the )?(?:police|court)"),
  word("shame on you|how dare you"),
  // privacy law and data requests
  word("(?:violat\\w*|breach\\w*|infring\\w*|against|in breach of|in violation of) (?:the )?(?:gdpr|dsgvo|rgpd|ccpa|data protection(?: law| act| regulation| rules)?|privacy (?:law|laws|act|regulation|rules))"),
  word("(?:gdpr|dsgvo|rgpd|ccpa) (?:complaint|violation|breach|request|article|art\\.? ?\\d+|erasure|right)"),
  word("data protection (?:authority|authorities|commissioner|complaint|violation|breach|regulator)|privacy (?:complaint|violation|breach|authority|commissioner)"),
  word("right to be forgotten|right to erasure|right of erasure|erasure request|right to object|subject access request|data subject (?:request|access)"),
  word("(?:delete|erase|remove|wipe|purge|destroy) (?:all )?(?:of )?(?:my|our) (?:personal )?(?:data|details|info|information|records?)"),
  // German
  word("das ist (?:nur |reiner |blosser |purer )?spam|(?:ist|sind) (?:nur |reiner )?spam|(?:als|fur) spam (?:gemeldet|markiert)"),
  word("unerwunschte (?:werbung|nachrichten|mails|e-?mails|zusendung|kontaktaufnahme|post)"),
  word("(?:verstoss|verstosst|verstossen) gegen (?:die |den )?(?:dsgvo|datenschutz\\w*|gdpr)|dsgvo[- ]?(?:verstoss|beschwerde|anfrage|verletzung)"),
  word("datenschutz(?:beauftragte\\w*|behorde|beschwerde|verstoss|verletzung)"),
  word("(?:melde|zeige|zeig) (?:ich )?(?:sie|euch|dich) (?:an|bei)|anzeige (?:erstatten|gegen)|rechtliche schritte|abmahnung|belastigung|belastigen sie mich|abzocke|betrug|betrugerisch"),
  word("(?:loschen|entfernen|vernichten) sie (?:bitte )?(?:meine|unsere|alle) (?:daten|personenbezogenen|angaben|informationen)|loschung (?:meiner|unserer) daten|recht auf (?:loschung|vergessenwerden|auskunft)"),
  // French
  word("c'?est (?:du |un )?spam|(?:ceci|cela|ca|il s'agit) (?:est |c'est )?(?:du )?spam|plainte|porter plainte|je (?:vais )?vous (?:signaler|denoncer)|harcelement|harceler|harcelez|cnil"),
  word("(?:supprimez|supprimer|effacez|effacer|detruisez) (?:mes|toutes mes|nos) donnees|droit (?:a l'|d')(?:oubli|effacement|acces|opposition)|(?:violation|non[- ]respect|infraction) (?:du|de la|au|a la) (?:rgpd|reglement general|protection des donnees)"),
  // Spanish
  word("(?:eso|esto|esta|este) es (?:spam|una estafa|acoso)|es spam|denunci\\w+|acoso|acosar\\w*|aepd"),
  word("(?:eliminen|borren|supriman|quiten) (?:mis|nuestros|todos mis) datos|derecho (?:al olvido|de supresion|de cancelacion|de acceso)|(?:violacion|incumplimiento|infraccion) (?:del |de la )?(?:rgpd|gdpr|ley de proteccion)"),
];

/** A message that is only the word "stop" (or "stop." or "stop, not interested") at the start of a sentence: not "stop by our booth", not "stop-over". */
const STOP_ALONE = /(?:^|[.!?]\s+)(?:please\s+)?(?:stop|stopp|basta)\s*(?:[.!,;]|$)/;

export interface StopScan {
  decision: StopClass | null;
  /** A stop wording was there but negated or conditional: not a stop, but a person should read it. */
  doubtful: boolean;
}

function scanList(list: readonly RegExp[], text: string): { hit: boolean; doubtful: boolean } {
  let hit = false;
  let doubtful = false;
  for (const re of list) {
    for (const at of matches(re, text)) {
      if (turnedAround(clauseBefore(text, at))) doubtful = true;
      else hit = true;
    }
  }
  return { hit, doubtful };
}

/**
 * The stop rule with its doubt, on a text. COMPLAINT outranks UNSUBSCRIBE when both are there ("stop spamming me, I will report you"). One stop wording that is not turned around is enough: a text that
 * has a negated wording AND a plain one is a stop. An invisible character is read both as nothing ("st​op") and as a space ("stop​messaging"): a stop in either reading counts.
 */
export function scanStop(text: string): StopScan {
  const readings = [fold(text)];
  const spaced = foldWith(text, " ");
  if (spaced !== readings[0]) readings.push(spaced);
  let complaintHit = false;
  let unsubscribeHit = false;
  let doubtful = false;
  for (const folded of readings) {
    const complaint = scanList(COMPLAINT_LIST, folded);
    const unsubscribe = scanList(UNSUBSCRIBE_LIST, folded);
    const alone = STOP_ALONE.test(folded.replace(/[^\p{L}\p{N}\s.!?,;'-]/gu, " ").replace(/\s+/g, " ").trim());
    complaintHit ||= complaint.hit;
    unsubscribeHit ||= unsubscribe.hit || alone;
    doubtful ||= complaint.doubtful || unsubscribe.doubtful;
  }
  const decision: StopClass | null = complaintHit ? "COMPLAINT" : unsubscribeHit ? "UNSUBSCRIBE" : null;
  return { decision, doubtful: decision === null && doubtful };
}

/** UNSUBSCRIBE, COMPLAINT or null. */
export function stopRule(text: string): StopClass | null {
  return scanStop(text).decision;
}

// ---------------------------------------------------------------------------------------------------------------------
// Hand-over reasons found in code
// ---------------------------------------------------------------------------------------------------------------------

const PRICE_LIST: readonly RegExp[] = [
  word("prices?|pricing|priced|costs?|costing|how much|quotes?|quotation|discounts?|fees?|rate card|rates|retainer|invoices?|payment terms?|budget|salary|salaries"),
  word("per (?:month|year|hour|seat|user|head|week)|monthly (?:fee|price|cost|rate)|annual (?:fee|price|cost)|price list"),
  word("contracts?|(?:service|master|framework|licen[cs]e|supply) agreements?|terms (?:and conditions|of service|of use|of business)|t ?& ?cs?|ndas?|non-?disclosure|licen[cs]e fees?|minimum commitment|lock-?in|cancell?ation terms|retention period"),
  /[$€£]\s?\d|\d\s?(?:usd|eur|gbp|dollars?|euros?|pounds?)\b/g,
  // German, French, Spanish
  word("preis(?:e|en)?|kosten|rabatt|vertrag|vertrage|honorar|gebuhr(?:en)?|prix|tarifs?|couts?|remise|contrat|devis|precios?|tarifas?|costos?|costes?|descuentos?|contratos?|presupuesto"),
];
const LEGAL_LIST: readonly RegExp[] = [
  word("lawyers?|attorneys?|solicitors?|legal|legally|lawsuit|sued|suing|liabilit(?:y|ies)|compliance|regulat(?:ion|ions|ory|ors?)|consent|law firm"),
  word("gdpr|ccpa|dsgvo|rgpd|dpa|dpo|data protection|privacy|personal data|data processing|data controller|data (?:subject )?request|subject access|right to be forgotten|erasure"),
  word("(?:how|where) did you (?:get|obtain|find|source|acquire) (?:my|our) (?:data|details|information|info|e-?mail|email|number|contact|profile)"),
  word("anwalt|rechtsanwalt|datenschutz|rechtlich\\w*|avocat|juridique|abogado|proteccion de datos|donnees personnelles|personliche daten"),
];
const BOT_LIST: readonly RegExp[] = [
  word("are you (?:a |an )?(?:real |actual )?(?:human|person|bot|robot|ai|machine|automated|chatbot|chat bot|script|program|automation)"),
  word("is this (?:a |an )?(?:real |actual )?(?:bot|robot|ai|automated|automatic|auto|human|real person|chatbot|mass message|template|automation)"),
  word("(?:am i|are we) (?:talking|speaking|chatting|writing|messaging) (?:to|with) (?:a |an )?(?:bot|robot|ai|human|real|person|machine|someone real)"),
  word("(?:written|generated|created|made|composed|drafted) (?:by|with|using) (?:an? )?(?:ai|bot|robot|chatgpt|gpt|machine|automation|tool|software|script|llm)"),
  word("chat ?gpt|llm|automated (?:message|reply|response|tool|system|outreach|messaging)|real person|(?:talk|speak|chat) (?:to|with) (?:a |an )?(?:real )?(?:human|person)"),
  word("sind sie ein (?:bot|roboter|mensch)|ist das ein (?:bot|roboter)|automatisch\\w* nachricht|von einer ki|etes[- ]vous (?:un )?(?:robot|bot|humain)|message automatique|eres un (?:bot|robot|humano)|mensaje automatico"),
];
const ANGRY_LIST: readonly RegExp[] = [
  word("angry|annoyed|annoying|unacceptable|disgusting|ridiculous|furious|outrageous|rude|insulting|offensive|pathetic|waste of (?:my )?time|stop wasting|unsolicited|unwanted|appalling|disrespectful|unprofessional|irritating|infuriating"),
];
const SPECIAL_LIST: readonly RegExp[] = [
  word("call me|give me a (?:call|ring)|ring me|phone me|can you call|please call|call us|(?:let'?s|can we) (?:talk|speak|chat) (?:now|right now|on the phone|by phone|over the phone)"),
  word("(?:my|our) (?:phone|mobile|cell|whatsapp|number|direct line)(?: number)? (?:is|:)|here'?s my (?:number|phone|mobile|e-?mail|email|cell)|whatsapp|telegram|text me|sms me|e-?mail me|email me|dm me"),
  word("(?:send|write|reach|contact|mail) (?:me )?(?:at|to|via|by|on) (?:my )?(?:e-?mail|email|mail|phone|whatsapp)|(?:contact|reach) me (?:at|on|via|by)"),
  word("attach(?:ed|ment|ments)?|(?:send|share) (?:me )?(?:the |a |your |some )?(?:deck|brochure|pdf|case stud(?:y|ies)|presentation|whitepaper|white paper|slides|proposal|document|file|one-?pager|portfolio|references?|demo video)"),
  word("(?:my|our) (?:home )?address|(?:my|our) (?:passport|id card|date of birth)|what is your (?:address|phone|number|mobile|e-?mail|email|full name|surname|last name|company registration|vat)"),
  word("meet (?:me )?(?:in person|at my|at our|tomorrow|today|at \\d+)|come (?:to|by) (?:my|our) (?:office|place|clinic|site)"),
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g,
];

/** A text that is only a word or two: too short to tell the language from (the rule says: treat as English). */
const SHORT_TEXT_WORDS = 3;

/** English function words. A text that has none of the foreign ones below, or more of these, is English. */
const ENGLISH_WORDS = new Set(
  "the and is are was were be been to of in on for with that this it you your we our i my me can could would will not have has do does thanks thank please hi hello yes no but if what when how who why from at by an a as or so just about more some any there they them their he she his her am let know interested send call time".split(" "),
);
/** Function words of German, French, Spanish, Italian, Portuguese and Dutch that are NOT also common English words. Compared folded (no accents). */
const FOREIGN_WORDS = new Set(
  (
    "ich nicht und der das ist wir ihr ihre ihnen mit bitte danke vielen guten kein keine keinen nein aber auch wie wann gerne haben sein sind noch sehr uns euch dass nur mich mir mein meine dich dir jetzt heute oder eine einen einer von bei nach dem den des auf aus wenn dann mehr schreiben interesse interessiert freundlichen grussen gruss hallo " +
    "je tu elle nous vous ils pas est les des une du de le la et pour avec sans merci bonjour bonsoir oui non mais ou qui que quoi dans sur ce cette ces mon ma mes votre vos notre nos suis sommes etes sont ai avons avez ont peux pouvez veux voulez besoin interesse interessee bien tres cordialement salutations " +
    "yo el los las una uno unos unas estoy estamos estan soy somos por para sin pero gracias hola buenos buenas dias tardes si como cuando donde quien mi mis su sus nuestro nuestra usted ustedes interesa interesado quiero quieres necesito tengo tenemos favor saludos muy mas ya ahora hoy manana " +
    "io che grazie ciao buongiorno buonasera sono siamo sei sia ma anche molto ti vi ci il lo gli della nel nella questo questa quello interessato vorrei posso possiamo cordiali saluti prego perche cosa " +
    "obrigado obrigada ola bom boa dia noite voce voces nao sim uma um muito tambem estou tenho preciso queria cumprimentos atenciosamente " +
    "ik jij wij het een niet van voor met zonder dank bedankt goedemorgen goedemiddag ja nee maar ook wel geen graag alstublieft mijn uw onze hebben heb kunnen kunt willen wil geinteresseerd groeten vriendelijke"
  ).split(" "),
);

/** How many words the text has, counting every two letters of Chinese, Japanese or Korean script as one word (these scripts have no spaces). */
function wordCount(text: string): number {
  const cjk = Math.ceil((text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) ?? []).length / 2);
  const rest = text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, " ");
  const other = (rest.match(/[\p{L}\p{N}]+/gu) ?? []).length;
  return cjk + other;
}

/**
 * Words that are English and, as far as a short list can say, nothing else: no other common language uses them for another word. A text of several words in the Latin alphabet with NONE of these (and
 * hardly any of the short ambiguous words in ENGLISH_WORDS: "a", "no", "do", "to", "at", "i") is not English even when no list knows its language (Polish, Swedish, Czech, Turkish, Danish, Romanian...).
 */
const STRONG_ENGLISH = new Set(
  (
    "the and are were been that this you your our with have has does thanks thank please hello but what when how who why from about more some any there they them their his let know interested send call would could not yes now then here where which while after before because should might must may being " +
    "good great nice sounds sound looks look sure maybe sorry regards tomorrow today month next again thx pls bye cya cheers yeah yep nope okay out get got see think very really much many another than only " +
    "i'm i'll i've you're we're it's that's don't doesn't can't won't isn't aren't hi morning afternoon evening happy glad welcome appreciate appreciated reaching forward already"
  ).split(" "),
);
/** A text with fewer Latin-alphabet words than this is never called "not English" for lacking English words: too little to tell. */
const NO_ENGLISH_MIN_WORDS = 4;

/** The words of a text in the Latin alphabet, folded, for the "no English word at all" rule: no web address, no e-mail address, no number, no single letter. */
function latinWords(text: string): string[] {
  const plain = fold(text)
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g, " ")
    .replace(/(?:https?:\/\/|www\.)\S+/g, " ");
  return (plain.match(/\p{Script=Latin}+(?:'\p{Script=Latin}+)?/gu) ?? []).filter((w) => w.length >= 2);
}

/**
 * True when the text is clearly not English: another alphabet, more foreign function words than English ones, or (the net for every language no list knows) several words and no English function
 * word among them. Texts of one to three words count as English. A text that is English in a way this cannot tell (only names, only product words) is handed to a person too: a minute of reading is the
 * cheap side. Deterministic.
 */
export function looksNotEnglish(text: string): boolean {
  if (wordCount(text) <= SHORT_TEXT_WORDS) return false;
  const letters = text.match(/\p{L}/gu) ?? [];
  const latin = text.match(/\p{Script=Latin}/gu) ?? [];
  if (letters.length > 0 && (letters.length - latin.length) / letters.length >= 0.4) return true;
  const tokens = fold(text).match(/[a-z']+/g) ?? [];
  let english = 0;
  let foreign = 0;
  for (const t of tokens) {
    if (ENGLISH_WORDS.has(t)) english += 1;
    else if (FOREIGN_WORDS.has(t)) foreign += 1;
  }
  if (foreign >= 2 && foreign > english) return true;
  // the net: several Latin-alphabet words, none of them clearly English, and the ambiguous short ones are at most a third of the words
  const words = latinWords(text);
  if (words.length < NO_ENGLISH_MIN_WORDS) return false;
  let strong = 0;
  let weak = 0;
  for (const w of words) {
    if (STRONG_ENGLISH.has(w)) strong += 1;
    else if (ENGLISH_WORDS.has(w)) weak += 1;
  }
  return strong === 0 && weak * 3 <= words.length;
}

/** True when there is nothing to read: empty, only emoji, only punctuation or symbols. */
export function hasNothingToRead(text: string): boolean {
  return !/[\p{L}\p{N}]/u.test(text);
}

/** A telephone number: nine to fifteen digits written with spaces, dashes, dots or brackets. A date such as 2026-12-15 or 15.12.2026 has eight digits and is not one. */
function hasPhoneNumber(text: string): boolean {
  return (text.match(/\+?\d[\d ().-]{6,}\d/g) ?? []).some((c) => {
    const digits = c.replace(/\D/g, "").length;
    return digits >= 9 && digits <= 15;
  });
}

const anyOf = (list: readonly RegExp[], text: string): boolean => list.some((re) => matches(re, text).length > 0);

/** The reasons found in code, in the order of HAND_OVER_REASONS, none twice. AI_UNSURE, TURN_LIMIT, NOT_ALLOWED, CANNOT_RECORD and ANSWERING_OFF are never found here (the AI step and the answer step add them: they depend on the AI's answer, the thread, the company, the recorded message and the answering switch). */
export function handOverReasons(text: string): HandOverReason[] {
  const found = new Set<HandOverReason>();
  if (hasNothingToRead(text)) {
    found.add("UNCLEAR");
    return HAND_OVER_REASONS.filter((r) => found.has(r));
  }
  const folded = fold(text);
  const stop = scanStop(text);
  if (anyOf(PRICE_LIST, folded)) found.add("PRICE_OR_CONTRACT");
  if (anyOf(LEGAL_LIST, folded)) found.add("LEGAL_OR_PRIVACY");
  if (anyOf(BOT_LIST, folded)) found.add("ARE_YOU_A_BOT");
  if (stop.decision === "COMPLAINT" || anyOf(ANGRY_LIST, folded)) found.add("COMPLAINT");
  if (looksNotEnglish(text)) found.add("NOT_ENGLISH");
  if (stop.doubtful) found.add("UNCLEAR");
  if (anyOf(SPECIAL_LIST, text.toLowerCase()) || hasPhoneNumber(text)) found.add("SPECIAL_REQUEST");
  return HAND_OVER_REASONS.filter((r) => found.has(r));
}

// ---------------------------------------------------------------------------------------------------------------------
// The booking cue
// ---------------------------------------------------------------------------------------------------------------------

const MEETING_CUE: readonly RegExp[] = [
  word("(?:i|we)(?:'ve| have|'ll| will)? (?:just )?(?:booked|scheduled|reserved|picked|chose|chosen|selected|grabbed|taken|set up|put in|added)"),
  word("(?:call|meeting|chat|slot|time|appointment|demo|session) (?:is |has been |was )?(?:booked|scheduled|confirmed|set)|(?:booking|appointment|meeting|time|slot) confirmed|confirm(?:ed|ing)? (?:the|our|this|that|my) (?:call|meeting|chat|slot|time|booking|appointment)|i confirm|confirmed for"),
  word("calendar (?:invite|invitation|link|event)"),
  word("(?:see|speak|talk|meet|chat) (?:to |with )?you (?:on|at|then|tomorrow|today|next|this|monday|tuesday|wednesday|thursday|friday)"),
  word("looking forward to (?:our|the|speaking|meeting|talking|chatting|seeing|it)"),
  word("(?:slot|time|date) (?:works|is good|is fine|is perfect|is confirmed)|works for me|that time works|see you (?:then|there|soon|on|at)"),
  /\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b/g,
  word("(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today) at \\d+"),
];

/** Does the text say a time was booked or confirmed? The AI may call a reply MEETING_CONFIRMED only when this is true. */
export function meetingCue(text: string): boolean {
  return anyOf(MEETING_CUE, fold(text));
}

// ---------------------------------------------------------------------------------------------------------------------
// The class
// ---------------------------------------------------------------------------------------------------------------------

/** What the code found in a reply. Holds no text, only fixed codes and booleans. */
export interface RuleResult {
  stop: StopClass | null;
  reasons: HandOverReason[];
  meeting_cue: boolean;
}

export function readRules(text: string): RuleResult {
  return { stop: stopRule(text), reasons: handOverReasons(text), meeting_cue: meetingCue(text) };
}

export interface ClassDecision {
  class: ReplyClass;
  /** "rule": the code decided (a stop, or no usable AI answer). "ai": the AI's valid, confident answer. */
  class_source: "rule" | "ai";
  /** Fixed reasons a person must read this. The code's reasons and the AI's, none twice, in the order of HAND_OVER_REASONS (a COMPLAINT by the rules always lists COMPLAINT first). */
  hand_over: HandOverReason[];
  /** The system may answer it: the class is INTERESTED or QUESTION and there is no hand-over reason at all. (The answer step still checks every other rule.) */
  answerable: boolean;
}

const ordered = (reasons: Iterable<HandOverReason>): HandOverReason[] => {
  const set = new Set(reasons);
  return HAND_OVER_REASONS.filter((r) => set.has(r));
};

/**
 * The final class of a reply.
 * 1. A stop by the rules is final: UNSUBSCRIBE or COMPLAINT, whatever the AI said. A COMPLAINT is always handed to a person; an UNSUBSCRIBE is closed.
 * 2. Otherwise the AI's answer counts only if it is exactly the strict shape and `confident` is true. Anything else (missing, invalid, not confident) is OTHER with AI_UNSURE.
 * 3. A stop the AI found alone (it says UNSUBSCRIBE or COMPLAINT, the rules found none) keeps its class and its source "ai", and is handed to a person: reasons COMPLAINT (first) or AI_UNSURE. The caller
 *    (reply-service.ts) stops the contact (do not contact, thread closed, waiting tasks cancelled) and, for COMPLAINT, pauses Autopilot with the reason SAFETY, but does NOT close the reply and does not
 *    suppress the company: a person confirms. A missed stop is a harm to the sender's name; a stop the AI got wrong costs one lead and a person can reopen it.
 * 4. The AI may say MEETING_CONFIRMED only when the text has a booking cue; otherwise the class is INTERESTED.
 * 5. The code's reasons are added to the AI's; none is ever taken away.
 */
export function decideClass(rules: RuleResult, ai: unknown): ClassDecision {
  if (rules.stop === "UNSUBSCRIBE") return { class: "UNSUBSCRIBE", class_source: "rule", hand_over: [], answerable: false };
  if (rules.stop === "COMPLAINT") return { class: "COMPLAINT", class_source: "rule", hand_over: ["COMPLAINT", ...ordered(rules.reasons).filter((r) => r !== "COMPLAINT")], answerable: false };

  const parsed = AiReplyClassification.safeParse(ai);
  if (!parsed.success || !parsed.data.confident) {
    return { class: "OTHER", class_source: "rule", hand_over: ordered([...rules.reasons, "AI_UNSURE"]), answerable: false };
  }
  const answer = parsed.data;
  if (answer.class === "UNSUBSCRIBE" || answer.class === "COMPLAINT") {
    const all = ordered([...rules.reasons, ...answer.hand_over, answer.class === "COMPLAINT" ? "COMPLAINT" : "AI_UNSURE"]);
    // a COMPLAINT always lists COMPLAINT first, like the code's own complaint
    const hand_over = answer.class === "COMPLAINT" ? ["COMPLAINT" as const, ...all.filter((r) => r !== "COMPLAINT")] : all;
    return { class: answer.class, class_source: "ai", hand_over, answerable: false };
  }
  const cls: ReplyClass = answer.class === "MEETING_CONFIRMED" && !rules.meeting_cue ? "INTERESTED" : answer.class;
  const hand_over = ordered([...rules.reasons, ...answer.hand_over]);
  return { class: cls, class_source: "ai", hand_over, answerable: hand_over.length === 0 && REPLY_ANSWERABLE_CLASSES.includes(cls) };
}
