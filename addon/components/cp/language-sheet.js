import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { localeTag, languageName } from '@fleetbase/ember-ui/components/layout/top-bar';

/** Every language the portal speaks, each in its own name, with a search. */
export default class CpLanguageSheetComponent extends Component {
    @service language;
    @tracked query = '';

    get options() {
        const query = this.query.trim().toLowerCase();
        return (this.language.languages || [])
            .map((entry) => {
                const tag = localeTag(entry.locale);
                const label = languageName(tag, tag) ?? entry.language;
                const english = languageName(tag, 'en');
                return { value: entry.locale, label, hint: english && english !== label ? english : null, lang: tag };
            })
            .filter((option) => !query || `${option.label} ${option.hint ?? ''}`.toLowerCase().includes(query));
    }

    @action search(event) {
        this.query = event.target.value;
    }

    @action pick(locale) {
        this.language.changeLocale(locale);
        this.args.onClose?.();
    }
}
