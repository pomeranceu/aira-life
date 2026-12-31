// What she says at once when she is touched, held, swung or dropped; her brain then goes on in its own words (core: speakUp).
// At least three words each: the voice garbles shorter ones (core: SpeechChunker).
const LINES = {
  stroke: { cs: ['Hihi, to lechtá!', 'Jé, co to děláš?', 'Hihihi, přestaň, to šimrá!', 'Hej, já jsem lechtivá!', 'Ách, to je divný pocit!', 'Hihi, tam ne, tam ne!', 'No tak, nech toho, hihi!', 'Ty mě chceš ulechtat!', 'Haha, dost, já nemůžu!', 'Jejda, to bylo nečekané!', 'Hihi, máš studenou myš!', 'Počkej, počkej, to lechtá!'],
    en: ['Hehe, that tickles!', 'Hey, what are you doing?', 'Hehehe, stop, it tickles!', 'Eek, I am ticklish!', 'Oh, that feels funny!', 'Hehe, not there, not there!', 'Come on, quit it, hehe!', 'Are you trying to tickle me?', 'Haha, enough, I can\'t take it!', 'Oh my, I did not expect that!', 'Hehe, your mouse is cold!', 'Wait, wait, that tickles!'] },
  annoyed: { cs: ['Tak už dost, ano?', 'Hej, řekla jsem dost!', 'Ty si nedáš pokoj!', 'No to snad ne, zase?', 'Ruce pryč, prosím tě!', 'Už to stačilo, slyšíš?', 'Kolikrát ještě, prosím tě?', 'Přestaň, myslím to vážně!', 'Hej, hej, hej, dost!', 'Tebe to ještě baví?'],
    en: ['Okay, that is enough!', 'Hey, I said enough!', 'You just never stop!', 'Oh no, not again!', 'Hands off, if you please!', 'That will do, you hear me?', 'How many more times?', 'Stop it, I mean it!', 'Hey, hey, hey, enough!', 'Is this still fun for you?'] },
  touch: { cs: ['Hej, co je?', 'Jé, ty ses mě dotkl!', 'No copak, copak chceš?', 'Ano, já tě vnímám!', 'Jejda, lekla jsem se!', 'Hm, co to bylo?', 'Ťuk, ťuk, jsem doma!', 'Tady jsem, co potřebuješ?', 'Och, ahoj, to jsi ty!', 'Hej, opatrně, ano?', 'Volal jsi mě snad?', 'No jo, už se dívám!'],
    en: ['Hey, what is it?', 'Oh, you poked me!', 'Well, what do you want?', 'Yes, you have my attention!', 'Eek, you startled me!', 'Hm, what was that?', 'Knock, knock, I am home!', 'I am here, what is it?', 'Oh, hi, it is you!', 'Hey, careful with me!', 'Did you just call me?', 'All right, I am looking!'] },
  grab: { cs: ['Hej, pusť mě dolů!', 'Jejda, kam mě to neseš?', 'Áá, já nemám zem pod nohama!', 'Co to děláš, polož mě!', 'Hej, já umím chodit sama!', 'No dovol, tohle se nedělá!', 'Pomoc, já letím!', 'Počkej, počkej, ne nahoru!', 'Uááá, to je výška!', 'Hej, já nejsem žádná hračka!', 'Už zase, to snad ne!', 'Nech mě, já chci dolů!', 'Hej, varuj mě aspoň předem!', 'Jé, pozor na můj účes!'],
    en: ['Hey, put me down!', 'Whoa, where are you taking me?', 'Eek, where did the floor go?', 'What are you doing, let go!', 'Hey, I can walk by myself!', 'Excuse me, you can\'t do that!', 'Help, I am flying!', 'Wait, wait, not up there!', 'Whoa, that is high!', 'Hey, I am not a toy!', 'Oh no, not this again!', 'Let me go, I want down!', 'Hey, warn me first next time!', 'Eek, mind my hair!'] },
  hold: { cs: ['Hihi, mně se to vlastně docela líbí!', 'Hihi, no dobře, je to příjemné.', 'Víš co? Ono je to docela fajn, hihi.', 'Hihi, nikomu to neříkej, ale líbí se mi to.', 'Tak jo, ještě chvilku mě drž, hihi.', 'Hihi, já se tu celá červenám!', 'Vlastně mi to vůbec nevadí, hihi.', 'Hihi, od tebe se nechám držet ráda.', 'No jo, líbí se mi to, spokojený?', 'Hihi, tady nahoře je hezky.', 'Já to nechtěla přiznat, ale baví mě to.', 'Hihi, už se vůbec nezlobím.', 'Ještě mě nepouštěj, jo? Hihi.', 'Hihi, na tohle bych si zvykla.'],
    en: ['Hehe, I actually kind of like this!', 'Hehe, okay, this feels nice.', 'You know what? This is pretty nice, hehe.', 'Hehe, don\'t tell anyone, but I like it.', 'Fine, hold me a little longer, hehe.', 'Hehe, now you made me blush!', 'I don\'t really mind it at all, hehe.', 'Hehe, I like it when you hold me.', 'Okay, I like it, are you happy now?', 'Hehe, it is nice up here.', 'I didn\'t want to admit it, but this is fun.', 'Hehe, I am not mad anymore.', 'Don\'t let go of me yet, okay? Hehe.', 'Hehe, I could get used to this.'] },
  ride: { cs: ['Wííí, ještě, ještě!', 'Fííí, to je rychlost!', 'Fúúú, to je jízda!', 'Júúú, já lítám!', 'Jupííí, výš, výš!', 'Juchúúú, to je paráda!', 'Uáááá, drž mě pevně!', 'Uííí, mně se točí hlava!', 'Jééé, jako na kolotoči!', 'Hohóóó, a znovu, znovu!', 'Áááá, já se směju i bojím!', 'Húúú, vlasy mi vlají!', 'Wííí, já jsem pták!', 'Fíha, ještě rychleji!', 'Jo, jo, jo, houpej!', 'Páni, to je lepší než houpačka!'],
    en: ['Wheee, again, again!', 'Wheee, so fast!', 'Whooo, what a ride!', 'Woohoo, I am flying!', 'Yippee, higher, higher!', 'Yahoo, this is great!', 'Whoaaa, hold me tight!', 'Weee, my head is spinning!', 'Yaaay, just like a carousel!', 'Whoopee, once more, once more!', 'Aaaah, I am laughing and scared!', 'Whooo, look at my hair fly!', 'Wheee, I am a bird!', 'Wow, go even faster!', 'Yes, yes, yes, swing me!', 'Oh wow, better than a swing!'] },
  flat: { cs: ['Au, au, au, moje břicho!', 'Uf, teď jsem placka!', 'Au, to byla rána!', 'Jauvajs, já jsem se rozplácla!', 'Uf, kdo zhasl světlo?', 'Au, podlaha je tvrdá!', 'Aaa, prásk, a ležím!', 'Uf, nech mě chvilku ležet!', 'Auvej, i nos mě bolí!', 'Au, tohle ti nezapomenu!'],
    en: ['Ow, ow, ow, my belly!', 'Oof, now I am a pancake!', 'Ouch, that was a hit!', 'Ow, I went completely splat!', 'Oof, who turned off the light?', 'Ouch, the floor is hard!', 'Aah, bang, and down I am!', 'Oof, let me lie here a moment!', 'Owie, even my nose hurts!', 'Ow, I will remember this!'] },
  hard: { cs: ['Au, moje kolena!', 'Uf, to byla výška!', 'Jauvajs, to bolelo!', 'Hej, to se nedělá!', 'Au, příště mě polož!', 'Uf, ještě že jsem celá!', 'Aaa, to byl pád!', 'Jejda, to křuplo!', 'Uf, přistání nic moc!', 'Au, ty jsi mě pustil!'],
    en: ['Ow, my poor knees!', 'Oof, that was high!', 'Ouch, that really hurt!', 'Hey, that was not nice!', 'Ow, put me down gently next time!', 'Oof, at least I am in one piece!', 'Aah, what a fall!', 'Oh dear, something cracked!', 'Oof, not my best landing!', 'Ow, you dropped me!'] },
  drop: { cs: ['Hop, a jsem dole!', 'Uf, zase pevná zem!', 'Jejda, to bylo rychlé!', 'Hej, opatrně se mnou!', 'Tak, a stojím!', 'Ups, málem jsem spadla!', 'No konečně, země!', 'Hop, přistání na jedničku!', 'Uf, to jsem se lekla!', 'Hej, příště líp!'],
    en: ['Hop, and I am down!', 'Phew, solid ground again!', 'Whoops, that was quick!', 'Hey, careful with me!', 'There, I am standing!', 'Oops, I almost fell over!', 'Finally, the ground again!', 'Hop, a perfect landing!', 'Phew, that scared me!', 'Hey, do it better next time!'] },
  seat: { cs: ['Jé, odsud je krásný výhled!', 'Tady se mi líbí, tady zůstanu!', 'Hop, a sedím!', 'Hezké okno, beru si ho!', 'Hlavně to okno teď nezavírej!', 'Mm, tady se hezky houpou nohy!'],
    en: ['Ooh, what a view from up here!', 'I like it here, I am staying!', 'Hop, and I am sitting!', 'Nice window, it is mine now!', 'Just do not close this window now!', 'Mm, a nice place to swing my legs!'] },
  gentle: { cs: ['Děkuju, to bylo jemné!', 'No vidíš, že to jde!', 'Tak, a jsem zpátky!', 'Hm, hezky jsi mě položil!', 'Ách, zase na zemi!', 'Jé, ty umíš být něžný!', 'Dobře, tady se mi líbí!', 'Fajn, tady zůstanu!', 'Díky za svezení!', 'No, to bylo milé!'],
    en: ['Thank you, that was gentle!', 'See, you can do it!', 'There, I am back!', 'Hm, you put me down nicely!', 'Ah, on the ground again!', 'Oh, you can be gentle!', 'Good, I like it here!', 'Fine, I will stay here!', 'Thanks for the ride!', 'Well, that was sweet!'] },
};

const left = {}; // the ones not said yet, shuffled: none comes back before all the others were said
const last = {};
/** The next one of `kind` as {cs, en}. */
export function line(kind) {
  const { cs, en } = LINES[kind];
  if (!left[kind]?.length) {
    left[kind] = cs.map((_, i) => i);
    for (let i = left[kind].length - 1; i > 0; i -= 1) { const j = Math.floor(Math.random() * (i + 1)); [left[kind][i], left[kind][j]] = [left[kind][j], left[kind][i]]; }
    if (left[kind].at(-1) === last[kind]) left[kind].reverse();
  }
  const i = last[kind] = left[kind].pop();
  return { cs: cs[i], en: en[i] };
}
export { LINES };
