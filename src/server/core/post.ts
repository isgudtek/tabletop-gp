import { reddit } from '@devvit/web/server';
import { postFlairOption } from './settings';

/**
 * Creates the app's own custom post (the splash with the Play button). `welcome` is set only by the install trigger,
 * so the post made when the app is installed shows the featured video; every other caller keeps the plain splash.
 */
export const createPost = async (welcome = false) => {
  return await reddit.submitCustomPost({
    title: 'THUMBTOP GP',
    // Subreddit flair, when the moderators configured a template, lands on every post this app creates.
    ...(await postFlairOption()),
    ...(welcome ? { postData: { welcome: true } } : {}),
  });
};
