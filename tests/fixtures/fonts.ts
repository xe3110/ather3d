// Two small fonts made for these tests with fontTools, deflated, in base 64.
// TINY: plain boxes with rules of every kind for Latin, Arabic and Devanagari letters. SHAPED: what HarfBuzz 14.4 makes of
// lines in it: each glyph's number and place, and how long the line is.
// VARIABLE: a font with PostScript outlines (CFF2) and a weight axis: `a` is a triangle, 700 high at the default weight.
export const TINY = 'eNp9ll1MFFcUx8+d2V12ABFWsPhFF0RFS1qkDTWGpKuh0BBLrVLTWoMOH+tSdpGsW0sb0xhjTNPwwBNpqA8+7IMxDaENDzwANcQHYngihhJDjG2INTRpeKDbQIzb/71zd+dgiXPzvzPzu1/nnLkfQ4KI8ugamVTT1PB+I7VSOZFvCfRC08mPTj/4a/JnopwGIuPvptOfHF8+v3CDKPcdvDd2xOy+G1t2/UgkFlH/4cXo1+HAnLeEyPRA9yJddudbE89uoWwCqosAeLcbZXhehSojsUR/qBBPJI4gS0YvddiBe9tQ1xjFe2vM7u+jN8iH8lK8B/suXU7ATly++/KdpO3Q0v2p7vNb6/8h03wmS//87NQSv4tVIcczySDnQhszmMaYxqd460SpoI3XQUUOkkeXGPTyNQPNQdLzp9AKtI6u4bkocCwWFVA1VAeFoGaoFWqDIlAcugrdhAahYSgJjUDj0DQ0C81DT6Bl6Qv0Agb5oQC0G9oP1UBHIfmlWrRnjt0yYsXIhbp76B7uhxA9D+UiP0ZnKExRU/iqfId9Db4W38eW1yqxKq0a612r3jpmfbhvNp1W8c7UJd+BTeu+59RN/55+nH6QnkyPSxPWHq9Nr/26Nvnv3tTz1Hrqj9RiaiH1W2rm0ecboh6kCnrVVYF5aSl/8pFKqZJqqJ4+wHy9QFHqpxs0SLfoDo3Bv1laoCV8kefCL4pFUFSLI6JBnBTnREQkxDUxIH4QSTEqJsSMeIjIOnbIeYBYHS56uwiPL/JJ836X93N+3eXXOR9w+QDnQy4f4vy2y29zftfldzkfc/kY51Mun+J8xuUznM+5fI7zRZcvcv7U5U85X3H5CufrLl9nXHgyvLxIPqPA4QWMFzBeyngp4xWMVzBezXg143WM1zEeYjzEeDPjzYy3Mt7KeBvjbYxHGI8wHmc8zvhVxq8yfpPxm4wPMj7I+DDjw4wnGU8yPsL4COPjjI8zPs34NOOzjM8yPs/4PONPGH/C+DLjy4yvMr6quEmvvoTaNTLPBh1A/nIykEy1S2ZS5i1zN7KlLjE0wZFIJ+gXMu243U7FnV1Xaqkyaid6qRb7LC7soPL88eA0y7wbyhq31CQv5ZDfbr8So9r26FcxOtLxZfwyhXq64r3UGLPjPXRC5a2xnlgPnVX5BdVLjtrr/dghSduTObdMNYLQo/lU7oW126mO4jRMj0SuOC6+FbMG6Tp+KF+3CqjeXoeC6VH0ZenygIr5buzKVfSmqmmqkbxq3E7kK9idnRNH4Fys0v3JtkmSX/InVWKg7yByH5KgIWOC1RtT9abVOe/XnnhRz6KtVAgSeCkJ6sSp5822T6j217UPeSrWciRJZ4zvkZ81ojoijs+ypBgni7SrHL4Z6rtKCXiQm7WzCqc/byc92YkzVbbbQgVqvIINrWv1t5ZPQ8zHfGWdPMtkmx3qSxaBbaPXEN0yjCRjKMeUf0058Jsnoc4Ct7eQ8qAFtshv7PQje/Eq3/K1h/2qx82tL6U9ypI9G6yvx1+MY319+gs9t3LpFE5ZPt/3q/l+NDujPXpGW1ni1VHwo7W7CmRU8+yeSC81YNaHqbnDjiboZLi716YzETsapnPdvd0Jao92X7QpEuvq7KbeeE88TIk4EH0T74uE8QebWQdC2Z1ZBc6YeXqOZtaF0FGz2KrwIxY7YX8b1sV3+JeYosfoJIgUYjEO6LuH9sHySjXOXhbPQ9lyZ90I/Z9qaHv8ajxn19j3P+ZEg1ND8wwzMLPkOpAxLMzOabkmPKrFRhvzUJqreshhPhRny3cjJiWYJbJG0aZe7kAPJao8sGm5nCnOCith5WVq3GJVY6fuwUO79JOBsbYR/QezPLFh';
export const VARIABLE = 'eNrzDwnxZ2BjcGBgYlBwdnMzKox8eoqBgZGHgYGhJDk3sYCBh2ErkH0DiE0yUhNT9N+9TAGyc4DYLAMowPKESQPIXgLEKhm5JRVMEQwgcAGIOXITKwoYmANA/BNAzMbACCSB+PDtbVzx/DZfGZiZX4Akn0cGPYHTRkAlX5j2ALnMQDdBAFAPs8J/CwYGsOnTGA+BTUIGQH4ASAcD1H4QYAKbwcAgAiQZwTQLgwKQZgFCED/p/38gmfj///8FEPOYGFgZ2L/wqBwWnC0BNkENLM4DJmWAJNMBhgNgCQcghNsBkmVmZGQU0Hwv9kOF7XfMzwD17zE9Aqx7xb5/inzfI/D9E4R+/zfg/W+ghBxIEyMja/d3DiEAgatKkw==';
export const SHAPED: readonly (readonly [string, readonly (number | readonly [glyph: number, x: number, y: number])[]])[] = [
	["AV", [[31, 0, 0], [32, 430, 0], 950]],
	["AflV fl", [[31, 0, 0], [38, 510, 0], [32, 1090, 0], [1, 1610, 0], [37, 1820, 0], 2390]],
	["A\u0301\u0300V", [[31, 0, 0], [33, 110, 690], [34, 110, 880], [32, 510, 0], 1030]],
	["\u0628\u0628\u0628 \u0628\u0631", [[16, 0, 0], [3, 360, 0], [1, 590, 0], [5, 800, 0], [4, 1050, 20], [3, 1290, -20], 1520]],
	["\u0628\u064e\u0651\u0628", [[5, 0, 0], [13, 300, 690], [14, 300, 540], [3, 250, -60], 480]],
	["\u0644\u064e\u0627\u0651\u0628", [[2, 0, 0], [14, 260, 620], [13, 370, 650], [11, 220, 0], 530]],
	["\u0628\u200c\u0628\u200d", [[3, 0, 0], [2, 230, 0], 450]],
	["\u0915\u093f", [[22, 0, 0], [17, 420, 0], 790]],
	["\u0930\u094d\u0915\u093f", [[22, 0, 0], [17, 420, 0], [25, 570, 500], 1240]],
	["\u0930\u094d\u0915\u094d\u0937\u0940", [[28, 0, 0], [23, 480, 0], [25, 630, 500], 1360]],
	["\u0915\u094d\u0924\u093f", [[22, 0, 0], [26, 420, 0], [30, 880, 0], 1380]],
	["\u0915\u094d\u200c\u0937\u0941", [[17, 0, 0], [21, 370, 0], [19, 780, 0], [24, 840, -300], 1610]],
	["\u0915\u094d\u200d\u0937", [[26, 0, 0], [19, 460, 0], 850]],
	["\u0924\u094d\u0930\u0941", [[30, 0, 0], [29, 60, -300], [24, 60, -750], 1430]],
	["\u0937\u094d\u0915\u094d\u0930\u093f", [[22, 0, 0], [27, 420, 0], [17, 890, 0], [29, 950, -300], 1750]],
	["\u0941\u0915", [[39, 0, 0], [24, 590, 0], [17, 1030, 0], 1400]],
	["\u0905\u0930\u094d\u0924\u0940", [[40, 0, 0], [30, 600, 0], [23, 1100, 0], [25, 1250, 500], 1980]],
];
// FOUR: rules for Khmer, Burmese, Sinhala and Tibetan letters. APPLE: Apple's own rules, one of each kind, whose lines CoreText sets the same.
// VARY: weight and width axes; at some styles, what HarfBuzz makes of a line, and the edges of `a` and `2` by fontTools.
// MARKS: lines in TINY without its `GPOS` table.
export const FOUR = 'eNp9lV9oW1Ucx78nuc3SLWnSNJJYhmalnWUEtlUJcVQJUjaJoGNWQRjVdFu9xcbFNLoM+lCK1Jc+FB+mBB+K9GH2oSiWUZyUruwhSEEIo+roQwWpISC9lCpSZPV7T9LeH1p2yuf8+fzO79xzTy6nUACaMQ43ghdef+Ol+GddrwKeDUCVr2Qzub+ON//N/iLxvTtyc+iPtYofcEfJbfNa5urpb9u6ucIXJGFSNPlcbew/IJ1mtlB8gZnM5XzMjFy/kgktt64DrvscX8pmijmcgod9PgOx3PXRAvfB4lm2x7D3RqynJnbeDvT+Cbe7akd/f8s8JVtVUzts3HChXpjjju0l+Ry+C66qml5Jlm5tumE0Ii78t5RJhXC32CQW2eXSBmmpv5HqIHGSICmSJv1kgJgkT8bIJJkmJTJL5hsnukJWyRqxT7xG+CbqETfkJSFynJwkZ8g50td4q/qe7dMKs1a6NfQ5JnlyBqKI+Uv+u/4f/D/6fwmkAoOBfKAQ+DTwTRBBI3g6eDaYCJ4L9kbGI6XIncjdyL3I/Uila3Vvzz55Zn4nMj/4X+bzh2Xu/bp9A9hOb1/Y7rV+su5Yc9ZX1ifWsNVsebY2tta3HgJblepEdbj6WvWV6vlqX7Xn4aXGL/AcHlfaD7VtCMGHY+z5+BdFJ86gFy+jH+9gBEV8jGl+mbexgGWs4mf8xl/xH+VVYRVTcZVUfeqiuqxMVVDjakp9rmbV1+p7VVYP6t+Q/nZ27DM+2/psK7uPfPu+6Pii9BOOn5B+yvFT0t9y/C3pZxw/I/2c4+ekX3D8gvRLjl+Svuz4svQVx1ekX3f8uvSbjt+U3nK8Jf2u43eFV8a+P9Fq9xmo+xbhW4SPCh8VvkP4DuHjwseFTwifED4lfEr4tPBp4fuF7xd+QPgB4U3hTeHzwueFHxN+TPhJ4SeFnxZ+WviS8CXhZ4WfFX5e+HnhF4VfFH5F+BXhV4VfFX5N+DXhN4TfEL4mfE17Nx5f7LyjuIwlGO+Z2TzaszezPegeHX7fRLIwPFjAed6WLLz56jfq/si+VQ00iagHRw5GimPv4MiNIfToOsl6FC/m8teG0KfrdD5nDuGirt/8KFP4kLuAzrNrt66PHNw0qvHfztB1k6498PKGiyPF+2wcX2IFtUbcS1KN1sDTXNPdyPfqvCf0ei1iduhgdoyzXTpuHBrvYLRZx30iHj6In+CzjsGnZxw9dIVOrhDW8ZCIt+vWPkUfutiGcJJ1m54XPnSdZxhv1/En/wXIJniX';
export const FOUR_LINES = [
	['\u1780\u17d2\u179a\u17c4', [[7, 0, 0], [31, 270, 0], [2, 780, 0], [8, 1000, 0], 1280]],
	['\u1780\u17d2\u1780\u17bb', [[2, 0, 0], [32, 220, 0], [6, 740, 0], 1000]],
	['\u17bb\u1780\u17c1', [[30, 0, 0], [6, 500, 0], [7, 760, 0], [2, 1030, 0], 1250]],
	['\u1000\u1031\u1036', [[13, 0, 0], [9, 330, 0], [16, 260, 0], 620]],
	['\u1004\u103a\u1039\u1000\u103c\u1031\u102f\u1036', [[13, 0, 0], [35, 330, 0], [9, 880, 0], [33, 1170, 0], [16, 1340, 0], [15, 1350, 0], 1700]],
	['\u1000\u1039\u1000', [[9, 0, 0], [34, 290, 0], 830]],
	['\u0dbb\u0dca\u200d\u0d9a\u0dd9\u0dcf', [[21, 0, 0], [17, 410, 0], [36, 780, 0], [22, 1340, 0], 1760]],
	['\u0d9a\u0dca\u200d\u0dbb\u0dd9', [[17, 0, 0], [20, -30, 0], [21, 370, 0], [18, 780, 0], 1160]],
	['\u0d9a\u0dca\u200d\u0dba\u0dca', [[17, 0, 0], [20, -30, 0], [19, 370, 0], [20, 360, 0], 760]],
	['\u0f62\u0f92\u0fb1\u0f72\u0f74', [[24, 0, 0], [39, -150, 0], [29, -50, 0], [28, -40, 0], 440]],
	['\u0f40\u0f72\u0f71', [[23, 0, 0], [27, -40, 0], [28, -50, 0], 430]],
	['\u0f72\u0f40', [[30, 0, 0], [28, 20, 0], [23, 500, 0], 930]],
];
export const APPLE = 'eNqVVD1MFEEYfTO7dxxwgMQrKCg2BhNijMFIiDEkUmJCYaKFJiRy8uMZ7jiCFEuHxMKCRAtznQYLGwpjgZ2BxoLCisLqGhMjhMJYaGL8YXwzO3czSyDqbN7OfG9mvu/NN98uBIB2LCPAQHFudgHv5TUg6Cc7OFkpzsvT4gogyrQn7pSXZr5fqr2kvUdEpeni1LkXJ/XaN8RQiURwgH2OvxJ9pcpi3DHIEcRF7W92eiHe2hev6X+c9lq5OlkUr2TI+Xe0eyvFeB5dyNLuoR1VqgtxdH/0I9f/AmR+vnpvkTrZgpyeh9ZOfH6yO3Gra/gbgmBPz+7eLJ3xe9SF1hNAImncE0SKmsQIrSnUjSe/dRimA6GdkTjctokd7Zv4RHwhftCjPk1ncgJxijhLDNlIiR99ggLfwvQhxth3Ise5LM90GzO4iwqWlDJnLBq7jFgp9UE9V8/UU0A98hRnzTuDVr7zfHrQhwEMYxTXMaF34gEe2/VTzATjn+++0M3hQR6Wjx0f+/yK41d8ftXxqz5fc3zN59ccv+bz645f9/kNx2/4/KbjN31+2/HbPr/j+B2frzu+nvAB/qXldV0z4yFvKzRMC9GKHG9HmcqqyZzp+9Fmq0aaPa6la62Ne9+a0SIRendaIFg9uDqiazQdU992aGMe5deNZTLmSrmM1PpGVduvSDZiZ3TdRYkWYeIKG1eizcZcjZr70lqJUkprQH8th7SKY1XLRKtWa/tEO0xufC1BM+cPo+QkDS29+l9D3CDKNq9xSlPIJ4PM/2jSp19OStm8Lyv1c0up38ZoT76tyO3WOk4Q+t84loqdPeLu/hbbRI70zHiU3I+w91SwMYabcRr5yRwbQzRzrP8vOrus6j+yJ9Qj';
export const APPLE_LINES = [
	['ab', [[10, 0, 0], [3, 300, 0], 530]],
	['xb xx', [[7, 0, 0], [8, 270, 0], [1, 550, 0], [7, 760, 0], [7, 1030, 0], 1300]],
	['fl', [[11, 0, 0], 310]],
	['l', [[5, 0, 0], [12, 250, 0], 570]],
	['mi', [[6, 0, 0], [9, 260, 0], 550]],
	['xm', [[7, 0, 0], [9, 110, 510], 560]],
	['axb', [[10, 0, 0], [7, 300, 0], [8, 570, 0], 850]],
];
export const VARY = 'eNqVVE9IVEEY/828fbbUlmaK0UG2EJNYIzctD0usYloWKppll2R11WVbc7FF7fZWSihCpIN0eIcunbp4iW7locOehGAPHcJb2Z9LUN7C6TfznrKGBM7wvZnffN/8vj/z8SAAlMOBhWxXx+XOYs/6Z0AO8XSwq693YKX70g/iFeKhroHB9k+nVRCwKJi5crOt/92v973EDvFUYiYx3fg2bBP/JG4YnUxk8RLDgHhKHBunfrNvXQGB48StE5kH4696bn2jvkg8MkF9TXatn/o+4u+psUTyXMuxBu7/UC6keGAvii+0byauS03m5oLriBLPEVdlpkYTaME14gJxaDIxl8UhZgeh8wlnp+7nmCeHbNUYOnfK48Xnr4fLY5uwrK9au3E7daZ0lRnxm4sFCW/wjhVW5JBPiGplxjCVDtuc2CjjWsZ7cpdWQmhGsYSo6PZYxIKvgYmwil9h1gB0/mVcBbVRjCjWj2tCKfVBvdjluRwnUI8mnuma3CE/3+J8xcWa6uro8rKIJAvJJLwbIiIi2lvT0ZNma1i9TOtNFAcgRRyFva39KP83xD8WlYYpZL7N5LJWsVqijnOWDl8rfE/MvXatavvkIGoRgejovH4DQVaGg/Gb17w7Nn0PQd9OUCfNGqSE0GH2OhJvSvXR2LL9DT6CUzhL2Lk39/SMz+0xix1m/cKGz38N/a3QnWF2ugdQ9yy+HRNMHVBiq98ZGC+p3f4rZZlpKqVaxdJWUbkoqPQOoy2FDtH3JxHYZg2j8Y3h3PFjkJeD7lwdW2h2IpVD0vQsrIce5Wwyl9Kdps+NwHOhYzbEtqEz7cJaNOOq/hesmvi1J8eih8O0rgzzdcJA3l5zXRdufh6xRwFLSGE57exBToenlhQB6bSptErPm7vsUfaCoPCu1BcX8uxZh6J3Ku1Q8gvGNkhb763Y2ELCjbNMMbShIJaEC7JuFfP7YQX+AsPxwDc=';
export const VARY_LINES = [
	[{}, [[1, 0, 0], [2, 360, 0], [3, 690, 0], 1340], [[50, 0, 350, 400], [0, 0, 620, 500]]],
	[{'wght': 820}, [[1, 0, 0], [4, 582, 0], [3, 1154, 0], 2167], [[50, 0, 531.7138671875, 400], [0, 0, 983.427734375, 409.14306640625]]],
	[{'wght': 250, 'wdth': 60}, [[1, 0, 0], [2, 221, 0], [3, 381, 0], 691], [[50, 0, 180.0018310546875, 400], [0, 0, 280.003662109375, 530]]],
];
export const MARKS = [
	['A\u0301\u0300V', [[31, 0, 0], [33, 40, 562], [34, 35, 1124], [32, 510, 0], 1030]],
	['\u0628\u064e\u0651\u0628', [[5, 0, 0], [13, 250, 1124], [14, 245, 562], [3, 250, 0], 480]],
	['\u0644\u064e\u0627\u0651\u0628', [[2, 0, 0], [14, 178, 562], [13, 338, 562], [11, 220, 0], 530]],
];

// MORE: rules for letters of the scripts that share a shaper, and small ones of others.
export const MORE = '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';
export const MORE_LINES = [
	['\ua98f\ua9bf\ua9b4', [[7, 0, 0], [2, 270, 0], [6, 490, 0], 750]],
	['\ua9b2\ua9ba\ua9c0\ua98f\ua9b6', [[5, 0, 0], [4, 250, 0], [57, 490, 0], [66, 1260, 0], [9, 1830, 0], 2120]],
	['\ua9ba\ua98f', [[5, 0, 0], [57, 250, 0], [2, 1020, 0], 1240]],
	['\u1b13\u1b44\u1b13\u1b3e\u1b35', [[12, 0, 0], [10, 320, 0], [67, 620, 0], [13, 1490, 0], 1820]],
	['\u1b61\u1b6b', [[15, 0, 0], [14, 10, 0], 350]],
	['\u182a\u182a\u180b\u1828\u182a', [[69, 0, 0], [72, 890, 0], [18, 1810, 0], [71, 2190, 0], 3100]],
	['\u07ca\u07eb\u07de', [[74, 0, 0], [23, 940, 0], [73, 940, 0], 1870]],
	['\u0710\u0712\u0710\u0710', [[76, 0, 0], [78, 960, 0], [27, 1940, 0], [26, 2410, 0], 2870]],
	['\u0715\u0710 \u0712\u0710\u0712', [[27, 0, 0], [78, 470, 0], [27, 1450, 0], [1, 1920, 0], [77, 2130, 0], [28, 3100, 0], 3580]],
	['\u070f\u0712\u0715\u0712\u0712\u0715\u0712\u0712\u0715\u0712\u0712\u0715', [[28, 0, 0], [27, 480, 0], [27, 950, 0], [28, 1420, 0], [27, 1900, 0], [27, 2370, 0], [28, 2840, 0], [27, 3320, 0], [27, 3790, 0], [28, 4260, 0], [27, 4740, 0], [80, 0, 0], [81, 1000, 0], [81, 1085, 0], [82, 2095, 0], [81, 3115, 0], [81, 3200, 0], [80, 4210, 0], 5210]],
	['\u0e19\u0e49\u0e33', [[30, 0, 0], [32, -20, 0], [31, -10, 0], [33, 500, 0], 1030]],
	['\u0e99\u0ec9\u0eb3', [[38, 0, 0], [36, 20, 0], [37, 10, 0], [35, 580, 0], 1130]],
	['\u1112\u119e\u11ab\u302e\uac00', [[42, 0, 0], [83, 620, 0], [84, 1650, 0], [85, 2690, 0], [43, 3740, 0], 4370]],
	['\u0d85\u0dcf\u0d9a', [[44, 0, 0], [57, 640, 0], [47, 1410, 0], [46, 2080, 0], 2740]],
	['\u0d91\u0dd9', [[45, 0, 0], [48, 650, 0], [57, 1330, 0], 2100]],
	['\u0905\u093e', [[49, 0, 0], [57, 690, 0], [50, 1460, 0], 2160]],
	['\u0995\u09d7\u0995', [[51, 0, 0], [86, 710, 0], [51, 1770, 0], 2480]],
	['\u0995\u09d7', [[51, 0, 0], [52, 710, 0], 1430]],
	['\u1200', [[87, 0, 0], 1070]],
	['\ud804\ude06\ud804\ude2c', [[55, 0, 0], [57, 750, 0], [56, 1520, 0], 2280]],
	['\ud803\udfcb\ud803\udfbf', [[88, 0, 0], [58, 1080, 0], 1860]],
	['\u302e', [[42, 0, 0], [57, 620, 0], 1390]],
	['\u1112\u119e\u302e\u11ab', [[42, 0, 0], [83, 620, 0], [84, 1650, 0], [41, 2690, 0], 3300]],
];
