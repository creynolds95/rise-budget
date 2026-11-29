/**
 * Built-in lines for the splash screen. Everything here was read against a published source;
 * a line that could not be checked is not in this file. The owner adds their own in Settings.
 *
 * Scripture is the ESV (The Holy Bible, English Standard Version, copyright Crossway), quoted
 * in short passages with the reference. Where a verse is cut at a sentence end the reference
 * carries a letter (6:24b). Quotes name the work they come from.
 */
export type SplashItem = { id: string; text: string; cite: string };

const v = (ref: string, text: string): SplashItem => ({
  id: `v:${ref}`,
  text,
  cite: `${ref} ESV`,
});

export const BUILT_IN_SCRIPTURE: SplashItem[] = [
  v('Matthew 6:21', 'For where your treasure is, there your heart will be also.'),
  v('Matthew 6:24b', 'You cannot serve God and money.'),
  v(
    'Matthew 6:33',
    'But seek first the kingdom of God and his righteousness, and all these things will be added to you.',
  ),
  v(
    'Luke 12:15',
    'Take care, and be on your guard against all covetousness, for one’s life does not consist in the abundance of his possessions.',
  ),
  v('Luke 12:21', 'So is the one who lays up treasure for himself and is not rich toward God.'),
  v('Luke 12:34', 'For where your treasure is, there will your heart be also.'),
  v('Mark 8:36', 'For what does it profit a man to gain the whole world and forfeit his soul?'),
  v('1 Timothy 6:8', 'But if we have food and clothing, with these we will be content.'),
  v('1 Timothy 6:10a', 'For the love of money is a root of all kinds of evils.'),
  v('Proverbs 10:22', 'The blessing of the Lord makes rich, and he adds no sorrow with it.'),
  v(
    'Proverbs 11:4',
    'Riches do not profit in the day of wrath, but righteousness delivers from death.',
  ),
  v(
    'Proverbs 11:28',
    'Whoever trusts in his riches will fall, but the righteous will flourish like a green leaf.',
  ),
  v(
    'Proverbs 13:11',
    'Wealth gained hastily will dwindle, but whoever gathers little by little will increase it.',
  ),
  v(
    'Proverbs 15:16',
    'Better is a little with the fear of the Lord than great treasure and trouble with it.',
  ),
  v('Proverbs 16:3', 'Commit your work to the Lord, and your plans will be established.'),
  v('Proverbs 16:8', 'Better is a little with righteousness than great revenues with injustice.'),
  v('Proverbs 16:9', 'The heart of man plans his way, but the Lord establishes his steps.'),
  v(
    'Proverbs 19:17',
    'Whoever is generous to the poor lends to the Lord, and he will repay him for his deed.',
  ),
  v(
    'Proverbs 19:21',
    'Many are the plans in the mind of a man, but it is the purpose of the Lord that will stand.',
  ),
  v(
    'Proverbs 21:5',
    'The plans of the diligent lead surely to abundance, but everyone who is hasty comes only to poverty.',
  ),
  v('Proverbs 22:7', 'The rich rules over the poor, and the borrower is the slave of the lender.'),
  v('Proverbs 23:4', 'Do not toil to acquire wealth; be discerning enough to desist.'),
  v(
    'Psalm 20:7',
    'Some trust in chariots and some in horses, but we trust in the name of the Lord our God.',
  ),
  v('Psalm 23:1', 'The Lord is my shepherd; I shall not want.'),
  v(
    'Psalm 24:1',
    'The earth is the Lord’s and the fullness thereof, the world and those who dwell therein.',
  ),
  v(
    'Psalm 34:10',
    'The young lions suffer want and hunger; but those who seek the Lord lack no good thing.',
  ),
  v(
    'Psalm 37:16',
    'Better is the little that the righteous has than the abundance of many wicked.',
  ),
  v(
    'Psalm 62:8',
    'Trust in him at all times, O people; pour out your heart before him; God is a refuge for us.',
  ),
  v(
    'Psalm 73:25',
    'Whom have I in heaven but you? And there is nothing on earth that I desire besides you.',
  ),
  v('Psalm 118:8', 'It is better to take refuge in the Lord than to trust in man.'),
  v(
    'Ecclesiastes 5:10',
    'He who loves money will not be satisfied with money, nor he who loves wealth with his income; this also is vanity.',
  ),
  v(
    'Isaiah 26:3',
    'You keep him in perfect peace whose mind is stayed on you, because he trusts in you.',
  ),
  v('Jeremiah 17:7', 'Blessed is the man who trusts in the Lord, whose trust is the Lord.'),
  v('Habakkuk 3:18', 'yet I will rejoice in the Lord; I will take joy in the God of my salvation.'),
  v('Exodus 20:3', 'You shall have no other gods before me.'),
  v(
    'Romans 13:8',
    'Owe no one anything, except to love each other, for the one who loves another has fulfilled the law.',
  ),
  v(
    '2 Corinthians 9:7',
    'Each one must give as he has decided in his heart, not reluctantly or under compulsion, for God loves a cheerful giver.',
  ),
  v('Philippians 4:13', 'I can do all things through him who strengthens me.'),
  v(
    'Philippians 4:19',
    'And my God will supply every need of yours according to his riches in glory in Christ Jesus.',
  ),
  v('Colossians 3:2', 'Set your minds on things that are above, not on things that are on earth.'),
  v(
    '1 John 2:15',
    'Do not love the world or the things in the world. If anyone loves the world, the love of the Father is not in him.',
  ),
  v('1 John 5:21', 'Little children, keep yourselves from idols.'),
  v('1 Peter 5:7', 'casting all your anxieties on him, because he cares for you.'),
];

export const BUILT_IN_QUOTES: SplashItem[] = [
  {
    id: 'q:lewis-mere-3-3',
    text: 'I am afraid the only safe rule is to give more than we can spare.',
    cite: 'C. S. Lewis, Mere Christianity (Book III, ch. 3)',
  },
  {
    id: 'q:augustine-conf-1-1',
    text: '…Thou madest us for Thyself, and our heart is restless, until it repose in Thee.',
    cite: 'Augustine, Confessions (I.1, tr. E. B. Pusey)',
  },
  {
    id: 'q:lewis-mere-3-3-charity',
    text: 'There ought to be things we should like to do and cannot do because our charitable expenditure excludes them.',
    cite: 'C. S. Lewis, Mere Christianity (Book III, ch. 3)',
  },
  {
    id: 'q:lewis-mere-2-3-happiness',
    text: 'God cannot give us a happiness and peace apart from Himself, because it is not there.',
    cite: 'C. S. Lewis, Mere Christianity (Book II, ch. 3)',
  },
  {
    id: 'q:piper-money-earn',
    text: 'Working to earn money to use for the cause of Christ is not the same as desiring to be rich.',
    cite: 'John Piper, Money: Currency for Christian Hedonism',
  },
  {
    id: 'q:piper-money-content',
    text: 'Christians can be, and ought to be, content with the simple necessities of life.',
    cite: 'John Piper, Money: Currency for Christian Hedonism',
  },
  {
    id: 'q:piper-money-giver',
    text: 'It is hard not to love the gift and forget the Giver.',
    cite: 'John Piper, Money: Currency for Christian Hedonism',
  },
  {
    id: 'q:piper-money-gold',
    text: 'No matter which way the market is moving, God is always better than gold.',
    cite: 'John Piper, Money: Currency for Christian Hedonism',
  },
  {
    id: 'q:piper-rich-toward-god',
    text: 'Being rich toward God is counting God greater riches than anything on the earth.',
    cite: 'John Piper, Let’s Be Rich Toward God',
  },
  {
    id: 'q:keller-idol-salvation',
    text: 'An idol is something you rely on instead of God for your salvation.',
    cite: 'Tim Keller, interview on Counterfeit Gods',
  },
  {
    id: 'q:keller-generous-more',
    text: 'If you have more than someone else, you should be generous with it.',
    cite: 'Tim Keller, interview on Generous Justice',
  },
  {
    id: 'q:keller-generosity-assets',
    text: 'A lack of generosity refuses to acknowledge that your assets are not really yours, but God’s.',
    cite: 'Tim Keller',
  },
  {
    id: 'q:keller-money-tragedy',
    text: 'Money cannot save you from tragedy, or give you control in a chaotic world. Only God can do that.',
    cite: 'Tim Keller, Counterfeit Gods',
  },
  {
    id: 'q:keller-resources-gift',
    text: 'If you have money, power, and status today, it is due to the century and place in which you were born, to your talents and capacities and health, none of which you earned. In short, all your resources are in the end the gift of God.',
    cite: 'Tim Keller, Generous Justice',
  },
];
