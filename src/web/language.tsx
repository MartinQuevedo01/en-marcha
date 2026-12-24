import { createContext, type ReactNode, use, useMemo } from 'react';
import type { Language } from '../plant/plant.ts';
import { createFormat, type Format } from './format.ts';
import { texts, type Texts } from './texts.ts';

interface Words { language: Language; t: Texts; f: Format }
const WordsContext = createContext<Words | null>(null);

export function Speak({ language, children }: { language: Language; children: ReactNode }) {
    const words = useMemo(() => ({ language, t: texts[language], f: createFormat(language) }), [language]);
    return <WordsContext value={words}>{children}</WordsContext>;
}

/** Los textos y los formatos en el idioma de quien mira. */
export function useWords() {
    const words = use(WordsContext);
    if (!words) throw new Error('Falta Speak');
    return words;
}
