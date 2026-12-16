# Export otázek pro Potapěče g02

**[Stáhnout coursekitg02-export.zip pro Windows a macOS](https://github.com/radekboukal/uu-coursekitg02-dataset/raw/refs/heads/main/coursekitg02-export.zip)**

Exportér stáhne otázky z kurzu ve StudyEngine nebo CourseKitu do souboru JSON. Ten pak načteš v [Potapěči pro Tampermonkey na GitHub Gistu](https://gist.github.com/radekboukal/5a33d257bc0a5f06bf69d2f386077bac).

## Rychlý start ze ZIPu

1. Nainstaluj [Node.js](https://nodejs.org/) ve verzi 22.18 nebo aktuální LTS. Další balíčky nepotřebuješ.
2. Rozbal **celý ZIP** do zapisovatelné složky. Složku `tools` ponech vedle spouštěčů.
3. Dvojklikem spusť **Export-Windows.cmd** ve Windows nebo **Export-macOS.command** na Macu.
4. Vlož URL kurzu ze StudyEngine nebo CourseKitu bez uvozovek a stiskni Enter. Prázdný řádek průvodce ukončí. Pokud se otevře prohlížeč, přihlas se do Plus4U.
5. Ve složce **exporty** vedle spouštěčů najdeš JSON pojmenovaný podle kurzu. V Potapěči klikni na **?** a vyber uložený soubor.

Pokud na macOS po rozbalení chybí oprávnění ke spuštění, otevři Terminál, napiš `bash` a mezeru, přetáhni do okna soubor `Export-macOS.command` a stiskni Enter.

## Příkazový řádek (volitelné)

V PowerShellu nebo Terminálu přejdi do složky `tools` z rozbaleného ZIPu nebo do kořene repozitáře. Nahraď adresu odkazem na kurz a ponech rovné apostrofy kolem celé adresy.

```sh
node export-coursekitg02-dataset.mjs 'https://uuapp.plus4u.net/uu-studyengine-maing01/517ae27fd83b3c3341b529c3d615fc1b/course/dashboard?oid=6aabf6eae97c7f83ca6b71c1' --out kurz.json
```

Bez parametru `--plus4u-login`, s prázdnou hodnotou nebo se samotným přepínačem se použije `plus4u-login.mjs` vedle exportéru. Vlastní modul zadej přes `--plus4u-login cesta/k/modulu.mjs`. Alternativou je `--devkit-root` s cestou k projektu s `uu_appg01_devkit-common`. Proměnná prostředí `UU_COURSEKIT_TOKEN` má přednost před přihlášením. Průvodce spustíš příkazem `node export-coursekitg02-dataset.mjs --wizard`.

## Přihlášení a výsledek exportu

Přihlašovací modul od verze 1.0.3 kombinuje výchozí certifikační autority Node.js se systémovými a případnými dodatečnými autoritami. Na Macu začni bez ručního exportu certifikátů a bez úprav `~/.zshrc`. Pokud se chyba `unable to get local issuer certificate` opakuje, zkontroluj verzi modulu příkazem `node plus4u-login.mjs --version` a požádej správce sítě o prověření certifikačního řetězce serveru nebo proxy.

Exportér využije uloženou relaci Plus4U nebo otevře prohlížeč pro přihlášení. Účet musí mít přístup k úplným otázkám dané větve. Příklad s `--out kurz.json` uloží výsledek do aktuální složky. Další způsoby přihlášení uvádí `node export-coursekitg02-dataset.mjs --help`.

- **StudyEngine g01** přijímá odkazy na dashboard i lekci s parametrem `oid`. Exportér zjistí CourseKit a větev ze studijního materiálu. Odkaz na lekci neomezuje export na jedinou lekci.
- **CourseKit g02** přijímá přímo adresu kurzu s `bid` nebo adresu větve jako `https://uuapp.plus4u.net/uu-coursekit-maing02/361bbe11e058e3b607825c721282f5b6/branch?id=6a91590b937fa7223f1e2521`. Bez určení větve se použije hlavní větev.

Pokud účet smí vypsat celou větev, exportér stáhne všechny její otázky. Při chybě `notAuthorizedToListWithoutOidList` získá ID otázek z dostupných lekcí a načte jejich aktuální znění po dávkách. Tento režim poznáš podle `source.scope = "lessons"`. Nezahrnuje otázky mimo dostupné lekce. Pokud některá požadovaná otázka chybí, soubor se neuloží.

Průvodce i příkaz bez `--out` použijí název kurzu ze StudyEngine, například `IoT Essentials.json`. Diakritika zůstane zachovaná, nepovolené znaky se nahradí podtržítkem a příliš dlouhé názvy se zkrátí. Při opakovaném exportu vznikne `IoT Essentials (2).json` a tak dál. U přímých odkazů na CourseKit nebo pokud název chybí, se použije AWID a ID větve. Vlastní název můžeš zadat přes `--out`. Existující soubory se nepřepisují.

JSON obsahuje zdroj a seznam otázek včetně odpovědí. Obrázky se načítají online.

## Instalace a aktualizace Potapěče

V prohlížeči s Tampermonkey otevři adresu z řádku `@downloadURL` v souboru **potapec-coursekitg02.user.js** a potvrď instalaci nebo přepsání starší verze. Po obnovení stránky kurzu zkontroluj verzi v liště. Přes **?** vpravo nahoře vyber JSON. Původní **potapec-multilang.user.js** používá formát g01.

Od verze 1.3.2 odkazují `@updateURL` a `@downloadURL` na stejný soubor v GitHub Gistu. V Tampermonkey ponech zapnutou kontrolu aktualizací. Pro další vydání zvyš `@version` i konstantu `VERSION` a nahraď soubor ve stejném Gistu pod stejným názvem. Lokální úpravy se na GitHub samy nenahrávají. Gist může číst kdokoli s odkazem, proto do něj vkládej pouze userscript.

Verzi spuštěného skriptu najdeš vlevo ve spodní liště. Označ myší jednoznačnou část zadání. Po uvolnění tlačítka myši skript při zapnuté automatice předvybere odpovědi **i se skrytou lištou nebo celým rozhraním**. Výběr zkontroluj a odešli ručně.

- **Ctrl+F7** skryje celé rozhraní včetně **?**. Dalším stiskem ho obnovíš podle původního nastavení lišty.
- **Ctrl+F8** zapne nebo vypne automatické předvyplňování. Stejnou volbu najdeš pod **?** jako **Předvybrat po označení zadání myší**. Při vypnuté automatice můžeš dál používat tlačítko **Předvybrat**.
- **Středník** nebo **prostřední tlačítko myši** přepíná jen spodní lištu. Při skrytém rozhraní tyto zkratky nereagují.

Nastavení se zachová i po obnovení stránky.

Skript podporuje textové volby, dlaždice, obrázky s rozpoznatelným ID souboru, spojování skupin, řazení, ano/ne a doplňování mezer (T01–T09). U doplňovaček počká na nabídku pro každou mezeru a ověří vložený text. Pokud další nabídku nerozpozná, zastaví se a předchozí volby zůstanou vyplněné. Výběr vždy zkontroluj a odešli ručně.

U řazení T07 skript po každém kliknutí ověří pořadí v cílovém seznamu. Pokud už jsi vložil první kroky ve správném pořadí, naváže na ně. Při jiném pořadí nebo nejednoznačné nabídce se zastaví. Odeslání zůstává ruční.

U T06 označ zadání před prvním spojením. Skript přiřadí položky podle textu v číslovaných skupinách nebo ve společné nabídce. Po každé dvojici či trojici ověří spojení ve výsledcích. Pokud nabídka není kompletní nebo položky nelze jednoznačně rozlišit, použij nápovědu v liště.

## Testy pro vývojáře

Testovací soubory jsou jen ve zdrojovém projektu. Lokální testy bez přihlášení spustíš příkazem `node --test --test-isolation=none export-coursekitg02-dataset.test.mjs plus4u-login-ca.test.mjs`. Předvýběr otestuješ otevřením `test-preselect.html` v prohlížeči.

Distribuční ZIP znovu vytvoříš z kořene projektu příkazem `pwsh -File packaging/build.ps1`. Balí se pouze soubory vyjmenované ve skriptu.
