import type { DataProperties, ResponseModelInterface } from '../src/index';
import { Model } from '../src/index';
import Image from './Image';

export default class NewsArticle extends Model {
    public id!: string;
    public title!: string;
    public teaserImage!: Image | null;

    /**
     * @protected
     */
    protected static endpoint: string = 'api/news-article';

    /**
     * Tell the model how to map from the response data
     * @param response
     */
    async map(response: ResponseModelInterface): Promise<DataProperties<NewsArticle>> {
        return {
            id: response.get('id', ''),
            title: response.get('attributes.title', ''),
            teaserImage: await response.hasOne('teaser_image', Image),
        };
    }
}
