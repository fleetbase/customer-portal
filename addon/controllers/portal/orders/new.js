import Controller from '@ember/controller';
import { tracked } from '@glimmer/tracking';

export default class PortalOrdersNewController extends Controller {
    queryParams = ['from'];
    @tracked from = null;
}
