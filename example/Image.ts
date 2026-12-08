import type { ResponseModelInterface } from '../src/index';
import { Model } from '../src/index';

export type TFormatName = 'square' | 'portrait' | 'landscape' | 'free' | 'wide' | 'cinema';

interface ImageFormat {
    src: string
    width?: number
    height?: number
    isLandscape: boolean
    isPortrait: boolean
}

export default class Image extends Model {
    id!: string;
    copyright!: string;
    information!: string;
    alt!: string;
    formats!: Record<TFormatName, ImageFormat>;

    // Tell the model how to map from the response data
    async map(responseModel: ResponseModelInterface) {
        return {
            id: responseModel.get<string>('id', ''),
            copyright: responseModel.get<string>('meta.copyright', ''),
            information: responseModel.get<string>('meta.information', ''),
            alt: responseModel.get<string>('meta.information', ''),
            formats: {
                square: {
                    src: responseModel.get<string>('meta.imageDerivatives.links.square.href', ''),
                    isLandscape: false,
                    isPortrait: false,
                },
                landscape: {
                    src: responseModel.get<string>('meta.imageDerivatives.links.landscape.href', ''),
                    isLandscape: true,
                    isPortrait: false,
                },
                portrait: {
                    src: responseModel.get<string>('meta.imageDerivatives.links.portrait.href', ''),
                    isLandscape: false,
                    isPortrait: true,
                },
                wide: {
                    src: responseModel.get<string>('meta.imageDerivatives.links.wide.href', ''),
                    isLandscape: false,
                    isPortrait: false,
                },
                free: {
                    src: responseModel.get<string>('meta.imageDerivatives.links.free.href', ''),
                    isLandscape: false,
                    isPortrait: false,
                },
                cinema: {
                    src: responseModel.get<string>('meta.imageDerivatives.links.cinema.href', ''),
                    isLandscape: false,
                    isPortrait: false,
                },
            },
        };
    }
}
