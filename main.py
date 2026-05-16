def define_env(env):
    """MkDocs macros plugin entry point."""

    @env.macro
    def youtube(video_id, title="YouTube video"):
        """Embed a YouTube video responsively."""
        return (
            f'<div class="youtube-embed" style="position:relative;padding-bottom:56.25%;height:0;overflow:hidden;max-width:100%;margin:1em 0">'
            f'<iframe src="https://www.youtube.com/embed/{video_id}" '
            f'title="{title}" '
            f'style="position:absolute;top:0;left:0;width:100%;height:100%" '
            f'frameborder="0" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture" '
            f'allowfullscreen></iframe>'
            f'</div>'
        )
