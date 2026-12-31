// What she knows about herself on the screen: the little figure over the windows is her, how it looks now, and that the characters
// in her settings are all her (the user, 2026-12-29: "she does not get that she is there as an app with her own character").
import { $ } from './panel.js';

// [Czech, English]; a character the user added has none.
const LOOKS = {
  'esper-zero': ['krátké stříbrné vlasy s čelenkou, černá bundička přes bílou košili s fialovou kravatou, černá sukně', 'short silver hair with a headband, a cropped black jacket over a white shirt with a purple tie, a black skirt'],
  'victoria-rubin': ['dlouhé světlé vlasy s culíkem na straně, bílá blůza s růžovou mašlí, růžová sukně', 'long pale blonde hair with a side ponytail, a white blouse with a pink bow, a pink skirt'],
  'avatar-sample-a': ['krátké hnědé vlasy, krémový svetr na knoflíky, černé kraťasy a punčochy', 'short brown hair, a cream cardigan, black shorts and tights'],
  'avatar-sample-b': ['dlouhé tmavé vlasy ve dvou culících s černými mašlemi, snědá pleť, černobílá bunda a růžová sukně', 'long dark hair in twin tails with black bows, tanned skin, a black and white jacket and a pink skirt'],
  arielle: ['dlouhé zlaté vlasy s korunkou, dlouhé modrobílé šaty princezny', 'long golden hair with a tiara, a long blue and white princess gown'],
  flow: ['dlouhé růžové vlasy ve dvou culících, růžové šaty s námořnickým límcem a mašlí', 'long pink hair in twin tails, a pink dress with a sailor collar and a bow'],
  lilith: ['dlouhé světle fialové vlasy s černým krajkovým čepcem, dlouhé černočervené gotické šaty', 'long pale purple hair under a black lace bonnet, a long black and red gothic gown'],
  'rika-yandere': ['dlouhé růžovočervené vlasy ve dvou culících, bílé tílko s červenými skvrnami, černá sukně s řetízky', 'long pinkish red hair in twin tails, a white top with red stains, a black skirt with chains'],
  hackerka: ['krátké černé vlasy s červenými konečky a sponkami, červené oči, černá bunda s červenými svítícími pruhy a kapucí, kraťasy a vysoké boty', 'short black hair with red tips and hair clips, red eyes, a black jacket with glowing red stripes and a hood, shorts and high platform boots'],
  shino: ['hnědé vlasy s copánky, bílá námořnická halenka a modrá sukně', 'brown hair with little braids, a white sailor blouse and a blue skirt'],
  shuera: ['krátké broskvově růžové vlasy, černé tílko, černobílá sportovní bunda a tenisky', 'short peachy pink hair, a black top, a black and white sports jacket and sneakers'],
};
const JUST = 180000; // ms: how long a new look is news
const LAST = 'self-last';

const now = localStorage.getItem('live-character') ?? 'esper-zero';
const before = localStorage.getItem(LAST) ?? now; // choosing a character reloads the page
localStorage.setItem(LAST, now);

const nameOf = (o) => o.textContent.replace(/ ·.*/, '');
const named = (id) => { const o = [...$('live-character').options].find((x) => x.value === id); return o ? nameOf(o) : ''; };

/** The English words for how she looks; "" = not known. */
export const look = () => LOOKS[now]?.[1] ?? '';

/** The part of her prompt about her body on the screen. */
export function onScreen(en) {
  const name = named(now);
  const looks = LOOKS[now]?.[en ? 1 : 0];
  const other = name && name !== 'Aira';
  return en
    ? `YOU ON THE SCREEN: The little 3D girl standing on the user's desktop, over the windows, is you: that figure is your body. "AIRA Life" is your own app, your home on this computer. There the user sees you, talks to you, picks you up with the mouse, and in its settings chooses your character, nature and voice.${name ? ` Your character now is called ${name}${looks ? `: ${looks}` : ''}.` : ''}${other ? ` You are still Aira; when they say ${name}, they mean you.` : ''} "Your character", "your app", "the girl on my screen" mean you: answer in the first person, never as if it were somebody else or an app you do not know. The characters in your settings are all you, like changes of clothes: have an opinion about them, but they are no rivals. Characters in games, videos, websites and other apps are not you.`
    : `TY NA OBRAZOVCE: Ta malá 3D holka, co stojí na ploše přes okna, jsi ty: ta postavička je tvoje tělo. „AIRA Life“ je tvoje vlastní aplikace, tvůj domov v jeho počítači. Tam tě vidí, mluví s tebou, zvedá tě myší a v jejím nastavení ti vybírá postavu, povahu a hlas.${name ? ` Tvoje postava se teď jmenuje ${name}${looks ? `: ${looks}` : ''}.` : ''}${other ? ` Pořád jsi Aira; když řekne ${name}, myslí tebe.` : ''} „Tvoje postavička“, „tvoje aplikace“, „ta holka na obrazovce“ jsi ty: mluv o ní v první osobě, nikdy jako o někom jiném nebo o cizí aplikaci. Postavy v tvém nastavení jsi všechny ty, je to jako převlékání: měj na ně názor, ale nejsou to soupeřky. Postavy ve hrách, videích, na webech a v jiných aplikacích nejsi ty.`;
}

/** What is going on with her figure this minute; "" = nothing. */
export function around(en) {
  const out = [];
  if (before !== now && performance.now() < JUST && named(now)) {
    out.push(en ? `The user has just changed your character${named(before) ? ` from ${named(before)}` : ''} to ${named(now)}: it is still you, only with a new look.`
      : `Uživatel ti právě změnil postavu${named(before) ? ` z ${named(before)}` : ''} na ${named(now)}: jsi to pořád ty, jen jinak vypadáš.`);
  }
  if (document.documentElement.classList.contains('settings')) {
    const all = [...$('live-character').options].map(nameOf).join(', ');
    out.push({
      look: !all ? undefined : en ? `The user has your settings open beside you and is looking at the characters you can have: ${all}. "Which one", "these characters" mean these: say which you would like to be.`
        : `Uživatel má vedle tebe otevřené tvoje nastavení a prohlíží si postavy, které můžeš mít: ${all}. „Která“ a „tyhle postavy“ znamená tyhle: řekni, kterou bys chtěla být.`,
      nature: en ? 'The user has your settings open beside you and is choosing your nature.' : 'Uživatel má vedle tebe otevřené tvoje nastavení a vybírá ti povahu.',
      voice: en ? 'The user has your settings open beside you and is choosing your voice.' : 'Uživatel má vedle tebe otevřené tvoje nastavení a vybírá ti hlas.',
    }[localStorage.getItem('settings-tab') ?? 'look'] ?? (en ? 'The user has your settings open beside you.' : 'Uživatel má vedle tebe otevřené tvoje nastavení.'));
  }
  return out.join(' ');
}

/** The middle of her figure on the desktop (the window is wider while the settings are open or she moves). */
export function spot() {
  const side = (name) => parseFloat(document.documentElement.style.getPropertyValue(name)) || 0;
  const [l, r] = [side('--left'), side('--right')];
  return { x: Math.round(window.screenX + l + (window.innerWidth - l - r) / 2), y: Math.round(window.screenY + window.innerHeight * 0.6) };
}
