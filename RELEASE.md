# Making a new release of jupyterlab-r-progress

Releases are on GitHub and conda-forge. The extension is not on PyPI or npm.

1. In a pull request, set the version in `package.json`, which the Python
   package takes, and write its changes in `CHANGELOG.md`. Merge it.
2. From a clean checkout of that commit, build the packages:

   ```bash
   pip install build
   python -m build
   ```

   `dist/` then has a source archive (`.tar.gz`), with the extension already
   built in it, and a wheel (`.whl`).

3. Make the GitHub release, with its tag, such as `v0.1.0`, the changes as its
   notes, and both files attached.
4. On conda-forge, the recipe builds from the source archive attached to the
   release, not from GitHub's archive of the tag, which doesn't have the
   built extension. It depends on `xeus-r`, with the oldest version that works,
   and not on `r-jupyter.progress`: the two are released separately.

The _Prep Release_ and _Publish Release_ workflows come from the extension
template, for the [Jupyter Releaser](https://github.com/jupyter-server/jupyter_releaser).
They would publish to PyPI and npm, and are not set up.
